// Search's device settings (recent searches, recently opened tickets, closed tickets on or off), and
// what the Search screen keeps while the app runs (the query and where the list was scrolled), so
// coming back from a result finds it as it was left.
import { useEffect } from "react";
import { searchSettings, type SearchSettings } from "../shared/contracts";
import { createDeviceStore } from "./device-store";
import { addRecentQuery, addRecentTicket, clearRecents } from "./search-model";
import { sourceKey, type Source } from "./source";

const store = createDeviceStore(searchSettings, "paseo-plugin-multica.search-settings.v1");

export function useSearchSettings(): { settings: SearchSettings; ready: boolean } {
  const { values, ready } = store.use();
  return { settings: values, ready };
}

export function rememberQuery(text: string) {
  if (text.trim()) store.update((current) => ({ ...current, queries: addRecentQuery(current.queries, text) }));
}

// A ticket page that has loaded its ticket, whoever opened it, goes first in "Recently opened". Reads
// the settings too, so the edit is saved even when Search hasn't been opened.
export function useRememberOpenedTicket(source: Source, ticket: { issueId: string; identifier: string; title: string } | null) {
  store.use();
  useEffect(() => {
    if (ticket) rememberOpenedTicket(source, ticket);
  }, [sourceKey(source), ticket?.issueId, ticket?.identifier, ticket?.title]);
}

function rememberOpenedTicket(source: Source, ticket: { issueId: string; identifier: string; title: string }) {
  const key = sourceKey(source);
  store.update((current) => {
    const first = current.tickets[0];
    // Already the newest with the same title: nothing to write.
    if (first && first.source === key && first.issueId === ticket.issueId && first.title === ticket.title) return current;
    return { ...current, tickets: addRecentTicket(current.tickets, { source: key, ...ticket, at: new Date().toISOString() }) };
  });
}

export function clearSearchRecents() {
  store.update(clearRecents);
}

export function setIncludeClosed(on: boolean) {
  store.update((current) => ({ ...current, includeClosed: on }));
}

// Shared by every host's copy of the plugin (a result on another host opens that host's screen,
// whose Search should show the same query).
interface Memory {
  text: string;
  scrollY: number;
  // Rows asked per source after "Show more", for the query in `text`.
  limits: Record<string, number>;
}

const MEMORY_KEY = Symbol.for("paseo-plugin-multica.search-memory.v1");

export function searchMemory(): Memory {
  const scope = globalThis as unknown as Record<symbol, Memory | undefined>;
  return (scope[MEMORY_KEY] ??= { text: "", scrollY: 0, limits: {} });
}
