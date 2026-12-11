// The inbox list keeps its places while you read it (issue #90): a row already shown stays where it
// is when its ticket gets a newer event (its text and unread dot change in place), and a ticket new
// to the list comes in at the top. The list view keeps what is on screen still while that happens
// (inbox-list-view.tsx). The order goes back to newest first when the list is opened again, its tab
// changes, or "N new" is tapped. Kept per tab and set of shown hosts, for this app session, so the
// list, the open ticket's "next row" and the phone's archive-and-next agree.
//
// A row that leaves (archived, snoozed) keeps its place in the remembered order. Undo (issue #151)
// marks it with `placeBack`, and it returns to that place instead of the top, and isn't "new"; a
// row that comes back any other way (a snooze running out, unarchived in Multica's app) is new.

// `previous`: the order remembered so far, rows that left included (null: none yet). `gone`: which of
// those left. `current`: the keys newest first. `backInPlace`: a key that left and comes back where
// it was. The result is the order to remember, rows that left included.
export function stableOrder(
  previous: readonly string[] | null,
  current: readonly string[],
  gone: ReadonlySet<string> = new Set(),
  backInPlace: (key: string) => boolean = () => false,
): string[] {
  if (!previous) return [...current];
  const known = new Set(previous);
  // New to the list, or back after leaving without Undo: on top, newest first.
  const arrived = current.filter((key) => !known.has(key) || (gone.has(key) && !backInPlace(key)));
  const moved = new Set(arrived);
  return [...arrived, ...previous.filter((key) => !moved.has(key))];
}

interface Kept {
  order: string[];
  present: Set<string>;
}

const orders = new Map<string, Kept>();

// Keys Undo is bringing back, until when (ms).
const placedBack = new Map<string, number>();
const PLACE_BACK_MS = 60_000;

// Undo is restoring this row: it goes back to where it was, in every list that showed it.
export function placeBack(key: string, now = Date.now()): void {
  placedBack.set(key, now + PLACE_BACK_MS);
}

// The row left again (archived or snoozed once more): a later return is not an Undo.
export function forgetPlaceBack(key: string): void {
  placedBack.delete(key);
}

export function isPlacedBack(key: string, now = Date.now()): boolean {
  const until = placedBack.get(key);
  if (until === undefined) return false;
  if (until > now) return true;
  placedBack.delete(key);
  return false;
}

// The rows in their kept order, remembering it. Idempotent, so calling it while rendering is safe.
export function keepOrder<Row extends { key: string }>(list: string, rows: readonly Row[], ready: boolean): Row[] {
  if (!ready) return [...rows];
  const kept = orders.get(list);
  const keys = rows.map((row) => row.key);
  const gone = kept ? new Set(kept.order.filter((key) => !kept.present.has(key))) : new Set<string>();
  const order = stableOrder(kept?.order ?? null, keys, gone, (key) => isPlacedBack(key));
  orders.set(list, { order, present: new Set(keys) });
  const byKey = new Map(rows.map((row) => [row.key, row]));
  return order.flatMap((key) => (byKey.has(key) ? [byKey.get(key)!] : []));
}

// Back to newest first, from the next render on.
export function resetOrder(list: string): void {
  orders.delete(list);
}
