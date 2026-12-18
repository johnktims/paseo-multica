// The sidebar's search session (SWE-2523): what Search inside the Inbox sidebar keeps while the app
// runs, so opening a result, choosing sources or a drawer that closes and opens again finds it as it
// was left. One session per surface: the sidebar's is its own, apart from the Search screen's
// (search-prefs.ts searchMemory) and from the device's recents, which it never writes. Close ends it.
// The sidebar and a workspace screen may come from different hosts' installations, so it lives on
// globalThis like the other shared state. Nothing here goes into a route.
import { sourceKey, type Source } from "./source-key.ts";

export type SearchKind = "all" | "tickets";

export interface SearchSession {
  // Search is showing over the Inbox.
  open: boolean;
  text: string;
  scrollY: number;
  // Rows asked per source after "Show more", for the query in `text`.
  limits: Record<string, number>;
  // The row picked last (opened, or moved to with the keys); null until there is one.
  highlight: string | null;
  // The sources this session searches (source keys), or null for every source on.
  scope: string[] | null;
  kind: SearchKind;
}

const KEY = Symbol.for("paseo-plugin-multica.sidebar-search-session.v1");

export function emptySession(): SearchSession {
  return { open: false, text: "", scrollY: 0, limits: {}, highlight: null, scope: null, kind: "all" };
}

export function sidebarSearchSession(): SearchSession {
  const scope = globalThis as unknown as Record<symbol, SearchSession | undefined>;
  return (scope[KEY] ??= emptySession());
}

// Close: the next Search starts afresh, across every source on.
export function endSession(session: SearchSession): void {
  Object.assign(session, emptySession());
}

// The sources a session searches: those on that it chose, in the host order. A chosen source that is
// no longer on is reported, never swapped for the others (the scope doesn't widen by itself).
export function scopedSources(shown: readonly Source[], scope: readonly string[] | null): { sources: Source[]; missing: string[] } {
  if (scope === null) return { sources: [...shown], missing: [] };
  const on = new Set(shown.map(sourceKey));
  return { sources: shown.filter((source) => scope.includes(sourceKey(source))), missing: scope.filter((key) => !on.has(key)) };
}

// Ticking a source in the picker. Every source ticked is "every source" (null), so one turned on
// later joins; the last one ticked stays ticked.
export function toggleScope(all: readonly string[], scope: readonly string[] | null, key: string): string[] | null {
  const current = (scope ?? all).filter((item) => all.includes(item));
  const next = current.includes(key) ? current.filter((item) => item !== key) : all.filter((item) => item === key || current.includes(item));
  if (next.length === 0) return current.length ? [...current] : [key];
  return next.length === all.length ? null : next;
}

// Only this source: the picker's quick choice.
export function onlyScope(all: readonly string[], key: string): string[] | null {
  return all.length === 1 && all[0] === key ? null : [key];
}

// All / Tickets shows once the results mix tickets with projects, pull requests or agents, and stays
// while Tickets is chosen so it can be undone.
export function showKindChoice(kind: SearchKind, tickets: number, others: number): boolean {
  return kind === "tickets" || (tickets > 0 && others > 0);
}
