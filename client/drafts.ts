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
