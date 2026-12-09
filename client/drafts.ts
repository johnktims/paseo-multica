// Unsent text (a comment, a pull request line comment) kept while its screen is away, so leaving
// a ticket and coming back, or Paseo's host picker moving the screen to another host, doesn't lose
// it. On globalThis, so a screen of another host's copy can say a draft is waiting (routing.ts).
// Only for this app session; nothing is saved.
const KEY = Symbol.for("paseo-plugin-multica.drafts");

function drafts(): Map<string, unknown> {
  const scope = globalThis as unknown as Record<symbol, Map<string, unknown> | undefined>;
  return (scope[KEY] ??= new Map());
}

export function readDraft<T>(key: string): T | undefined {
  return drafts().get(key) as T | undefined;
}

// An empty value clears the draft.
export function writeDraft(key: string, value: unknown) {
  if (value === null || value === undefined || value === "") drafts().delete(key);
  else drafts().set(key, value);
  for (const listener of [...(watchers().get(key) ?? [])]) listener(value);
}

const WATCH_KEY = Symbol.for("paseo-plugin-multica.draft-watchers");

function watchers(): Map<string, Set<(value: unknown) => void>> {
  const scope = globalThis as unknown as Record<symbol, Map<string, Set<(value: unknown) => void>> | undefined>;
  return (scope[WATCH_KEY] ??= new Map());
}

// Calls `listener` when the draft under `key` is written, by its box or from elsewhere (the
// outbox's Edit puts a comment's text back). Returns the unsubscribe.
export function watchDraft(key: string, listener: (value: unknown) => void): () => void {
  const all = watchers();
  const set = all.get(key) ?? new Set();
  set.add(listener);
  all.set(key, set);
  return () => {
    set.delete(listener);
    if (set.size === 0) all.delete(key);
  };
}

// Whether any draft is kept under a record's key prefix (a ticket's comment and its replies).
export function hasDraft(prefix: string): boolean {
  for (const key of drafts().keys()) if (key.startsWith(prefix)) return true;
  return false;
}

export function ticketDraftPrefix(sourceKey: string, issueId: string): string {
  return `ticket:${sourceKey}:${issueId}:`;
}

export function prDraftKey(sourceKey: string, repo: string, number: number): string {
  return `pr:${sourceKey}:${repo}#${number}`;
}
