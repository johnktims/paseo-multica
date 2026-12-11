// The board's tickets as changes since what the client already has (performance round 3). Every
// live update used to refetch the whole list (about 360 KB at 500 tickets, 1.4 MB at 2,000) to
// change one card. Now the server remembers, per list, a hash of each card it last answered with (a
// version), and answers a client that names that version with only the cards that changed, the ids
// that went, and a hash of the list's order; the client patches its copy and checks the order (a
// mismatch, or a version the server no longer has, gets the whole list).
//
// Pure: the server keeps a DeltaCache per process; the client calls applyDelta.

export interface Card {
  id: string;
}

// An item's id: its `id` (a card, a message), or what the caller says (a thread's root comment).
export type IdOf<C> = (item: C) => string;
const ownId = (item: unknown) => (item as Card).id;

export interface IssuesDelta<C> {
  version: string;
  // Every card (the client had nothing, or a version the server no longer has).
  full: boolean;
  // Full: every card in order. Otherwise the cards that are new or changed, in list order.
  rows: C[];
  removed: string[];
  // A hash of the ids in order, to check the patched list against.
  order: number;
  // Every id in order, when the order changed since the client's version (a card moved).
  ids?: string[];
}

// FNV-1a over a string, 32 bits.
export function hashText(text: string): number {
  let hash = 0x811c9dc5;
  for (let index = 0; index < text.length; index++) {
    hash ^= text.charCodeAt(index);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return hash >>> 0;
}

export function orderHash(ids: readonly string[]): number {
  return hashText(ids.join("\n"));
}

interface Snapshot {
  version: string;
  hashes: Map<string, number>;
  order: number;
  ids: string[];
}

// How many versions of each list the server keeps (several clients may be a step or two apart).
const KEPT = 4;
// How many lists (connection and project selection) it keeps them for.
const LISTS = 32;

export class DeltaCache {
  private lists = new Map<string, Snapshot[]>();
  private counter = 0;
  private readonly boot: string;

  constructor(boot = Math.random().toString(36).slice(2, 8)) {
    this.boot = boot;
  }

  answer<C>(listKey: string, cards: readonly C[], since: string | null, idOf: IdOf<C> = ownId): IssuesDelta<C> {
    const hashes = new Map<string, number>();
    for (const card of cards) hashes.set(idOf(card), hashText(JSON.stringify(card)));
    const ids = cards.map(idOf);
    const order = orderHash(ids);
    const kept = this.lists.get(listKey) ?? [];
    const before = since ? kept.find((snapshot) => snapshot.version === since) : undefined;
    // Unchanged since the newest version: answer with it (no new version for nothing).
    const newest = kept.at(-1);
    let version: string;
    if (newest && newest.order === order && newest.hashes.size === hashes.size && [...hashes].every(([id, hash]) => newest.hashes.get(id) === hash)) version = newest.version;
    else {
      version = `${this.boot}.${++this.counter}`;
      this.lists.delete(listKey);
      this.lists.set(listKey, [...kept, { version, hashes, order, ids }].slice(-KEPT));
      if (this.lists.size > LISTS) this.lists.delete(this.lists.keys().next().value!);
    }
    if (!before) return { version, full: true, rows: [...cards], removed: [], order };
    const rows = cards.filter((card) => before.hashes.get(idOf(card)) !== hashes.get(idOf(card)));
    const removed = [...before.hashes.keys()].filter((id) => !hashes.has(id));
    // What the client's patch gives (kept cards in place, new ones at the end): the order goes along
    // only when that isn't the server's.
    const gone = new Set(removed);
    const patched = [...before.ids.filter((id) => !gone.has(id)), ...rows.filter((card) => !before.hashes.has(idOf(card))).map(idOf)];
    return orderHash(patched) === order ? { version, full: false, rows, removed, order } : { version, full: false, rows, removed, order, ids };
  }
}

// The client's list after a delta: changed cards replaced in place, new ones added at the end in the
// order given, removed ones dropped. Null when the result's order doesn't match the server's (the
// caller then asks for the whole list).
export function applyDelta<C>(previous: readonly C[], delta: IssuesDelta<C>, idOf: IdOf<C> = ownId): C[] | null {
  if (delta.full) return delta.rows;
  if (delta.rows.length === 0 && delta.removed.length === 0) return orderHash(previous.map(idOf)) === delta.order ? (previous as C[]) : null;
  const changed = new Map(delta.rows.map((card) => [idOf(card), card]));
  if (delta.ids) {
    // A card moved: rebuild in the server's order from the cards held and the ones sent.
    const mine = new Map(previous.map((card) => [idOf(card), card]));
    const next: C[] = [];
    for (const id of delta.ids) {
      const card = changed.get(id) ?? mine.get(id);
      if (!card) return null;
      next.push(card);
    }
    return next;
  }
  const gone = new Set(delta.removed);
  const next: C[] = [];
  for (const card of previous) {
    const id = idOf(card);
    if (gone.has(id)) continue;
    const update = changed.get(id);
    next.push(update ?? card);
    if (update) changed.delete(id);
  }
  for (const card of changed.values()) next.push(card);
  return orderHash(next.map(idOf)) === delta.order ? next : null;
}

// The same for an answer that is an object with one long list in it (a ticket's comment threads, a
// chat's messages): the list goes as a delta, the rest of the object whole. The version names the
// list's version.
export interface ObjectDelta<T, K extends keyof T> {
  version: string;
  rest: Omit<T, K>;
  list: IssuesDelta<T[K] extends readonly (infer C)[] ? C : never>;
}

export function answerObject<T, K extends keyof T>(cache: DeltaCache, key: string, value: T, field: K, since: string | null, idOf?: IdOf<T[K] extends readonly (infer C)[] ? C : never>): ObjectDelta<T, K> {
  type C = T[K] extends readonly (infer C)[] ? C : never;
  const { [field]: items, ...rest } = value;
  const list = cache.answer(key, items as unknown as readonly C[], since, idOf);
  return { version: list.version, rest: rest as Omit<T, K>, list };
}

// The client's object after an ObjectDelta, or null to ask for all of it.
export function applyObjectDelta<T, K extends keyof T>(previous: T | undefined, delta: ObjectDelta<T, K>, field: K, idOf?: IdOf<T[K] extends readonly (infer C)[] ? C : never>): T | null {
  type C = T[K] extends readonly (infer C)[] ? C : never;
  const items = delta.list.full ? delta.list.rows : previous ? applyDelta(previous[field] as unknown as readonly C[], delta.list, idOf) : null;
  if (!items) return null;
  return { ...(delta.rest as object), [field]: items } as T;
}
