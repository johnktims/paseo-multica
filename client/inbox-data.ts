import { useSettings } from "@getpaseo/plugin/client";
import { sortRow } from "../shared/needs-me";
import { useToast } from "@getpaseo/plugin/client/ui";
import { useQueries, useQueryClient } from "@tanstack/react-query";
import { useRef } from "react";
import { navSettings, inboxFilterOptionsRpc, type InboxFilterCatalog, inboxActionRpc, inboxBulkRowsRpc, inboxBulkRpc, inboxCountRpc, inboxListRpc, type INBOX_TABS, type InboxListEntry } from "../shared/contracts";
import { mergeNewestFirst } from "./host-selection";
import { useHostWaves } from "./host-waves";
import { keepSide, afterAction, afterBulk, afterRows, rowKey, tagRows, toRows, unreadEntries, type BulkAction, type HostRow, type InboxRow } from "./inbox-list";
import { forgetPlaceBack, keepOrder, placeBack } from "./inbox-order";
import { filterSignature, isFilteredOn, keepMatching, meBySource, shownFilters, type InboxFilters } from "./inbox-filter";
import { useInboxFilters, type InboxFilterState } from "./inbox-filter-prefs";
import { liveStateOf, useLiveSources } from "./live";
import type { SnoozeUntil } from "./snooze-menu";
import { callOn, keyFor, type Source, sourceKey, sourceOf } from "./source";

// Both active pages use the same "inbox" RPC tab and filter rules. Remember the
// page while the app runs so a phone ticket and its list walk the same side.
export type InboxTab = (typeof INBOX_TABS)[number];
export type InboxPage = InboxTab | "updates";
let remembered: InboxPage = "inbox";
export const currentPage = () => remembered;
export const activeInboxPage = () => remembered === "updates" ? "updates" : "inbox";
export function rememberPage(page: InboxPage) {
  remembered = page;
}
export function useSplitInbox() {
  const settings = useSettings(navSettings);
  return settings.status !== "ready" || settings.values.splitInbox;
}
// A snooze's end (issue #151): the time, and the nearest preset for a host on an older plugin.
export type Until = SnoozeUntil;

// A ticket on a host (and one of its connections).
export interface TicketRef extends Source {
  issueId: string;
  // The ticket key, when the opener knows it (a phone's screen title).
  identifier?: string;
  // Its title, when known: a phone's screen title reads "LUM-1 · Retry failed card payments".
  title?: string;
}

const listKey = (source: Source, tab: InboxTab) => keyFor(source, "inbox-list", tab);

// Which list a kept order (inbox-order.ts) belongs to: a tab over a set of hosts.
export function inboxListId(tab: InboxTab, sources: readonly Source[]): string {
  return `${tab}|${sources.map(sourceKey).join(",")}`;
}

export interface InboxRows {
  // Every shown host's rows in one list, newest first, except that a row already shown keeps its
  // place while the list is open (inbox-order.ts).
  rows: HostRow[];
  // True until every host has answered once.
  loading: boolean;
  errors: { hostId: string; message: string }[];
  refetch(): Promise<unknown>;
}

// Recomputed only when one of `deps` changes (compared one by one, whatever their number), so rows
// keep their identity across renders that change nothing in them.
function useMemoBy<T>(compute: () => T, deps: readonly unknown[]): T {
  const memo = useRef<{ deps: readonly unknown[]; value: T } | null>(null);
  const current = memo.current;
  if (current && current.deps.length === deps.length && current.deps.every((dep, index) => Object.is(dep, deps[index]))) return current.value;
  const value = compute();
  memo.current = { deps, value };
  return value;
}

// One `inbox list` per shown host, merged. The rows are worked out again when a list's data changes
// (or the minute does, for "5m"), not on every render.
export function useInboxRows(tab: InboxTab, sources: readonly Source[], catalogs?: Catalogs, staleTime?: number): InboxRows {
  useLiveSources(sources);
  const split = useSplitInbox() && tab === "inbox";
  const queries = useQueries({
    queries: sources.map((source) => ({
      queryKey: listKey(source, tab),
      queryFn: () => callOn(source, inboxListRpc, { filter: tab }),
      staleTime,
      refetchInterval: liveStateOf(source).live ? (false as const) : 30_000,
    })),
  });
  const loading = queries.some((query) => query.data === undefined && !query.error);
  const id = inboxListId(tab, sources);
  // A host that answers after another is shown below its rows, not among them (client/host-waves.ts).
  const waves = useHostWaves(sources.map((source) => `${tab}:${sourceKey(source)}`), queries.map((query) => query.data !== undefined || Boolean(query.error)));
  const minute = Math.floor(Date.now() / 60_000);
  const rows = useMemoBy(() => {
    const now = Date.now();
    const lists = sources.map((source, index) => ({ ...source, wave: waves[index], items: queries[index]?.data ? toRows(queries[index].data, now, split, catalogs?.bySource.get(sourceKey(source))?.me) : [] }));
    const newest = mergeNewestFirst(lists, (row: InboxRow) => row.at).flatMap(({ hostId, connection, item }) => tagRows(hostId, [item], connection));
    return keepOrder(id, newest, !loading);
  }, [id, split, catalogs, loading, minute, waves.join(), ...queries.map((query) => query.data)]);
  return {
    rows,
    loading,
    errors: queries.flatMap((query, index) => (query.error ? [{ hostId: sources[index].hostId, message: query.error.message }] : [])),
    refetch: () => Promise.all(queries.map((query) => query.refetch())),
  };
}

export interface FilteredInboxRows extends InboxRows {
  // The tab's rows before the filters (for "n of m", the menu's counts and bulk actions' scope).
  all: HostRow[];
  olderSources: string[];
  // The device's filter as saved, and as it applies to the shown sources (what the rows went through).
  prefs: InboxFilterState;
  filters: InboxFilters;
  filtered: boolean;
  // Each shown source's workspace lists, for the filter menu's options.
  catalogs: Catalogs;
  // Which list a kept place belongs to: the tab, the hosts and the filters.
  viewId: string;
}

// Rows that matched while the list was open, per list and filters (issue #138): kept on screen after
// a live update makes them stop matching. Shared by the list and its open ticket (next row, J / K),
// so both walk the same rows; forgotten when the list is opened again.
const keptRows = new Map<string, Set<string>>();

// Preserve the winning comment when opening it clears all unread events. Shared
// with the phone ticket screen until the list reopens or changes tab.
const pinned = new Map<string, Map<string, HostRow>>();
export function resetKept(listId: string): void {
  pinned.delete(listId);
  for (const key of [...keptRows.keys()]) if (key === listId || key.startsWith(`${listId}#`)) keptRows.delete(key);
}

// What each shown source's workspace offers the filters (labels, projects, statuses, people, agents),
// kept five minutes: opening the menu again costs nothing. A host without it (an older plugin) offers
// what its rows hold.
export interface Catalogs {
  bySource: ReadonlyMap<string, InboxFilterCatalog>;
  // Sources whose plugin has no filter options (an older copy): their rows lack the new fields.
  legacy: ReadonlySet<string>;
}

export function useFilterCatalogs(sources: readonly Source[]): Catalogs {
  const queries = useQueries({
    queries: sources.map((source) => ({
      queryKey: keyFor(source, "inbox-filter-options"),
      queryFn: () => callOn(source, inboxFilterOptionsRpc, {}),
      staleTime: 5 * 60_000,
      retry: false,
    })),
  });
  // A host that is down keeps its last known lists (the query keeps its data); one that never had any
  // and fails as an unknown RPC is on an older plugin.
  return useMemoBy(
    () => ({
      bySource: new Map(sources.flatMap((source, index) => (queries[index]?.data ? [[sourceKey(source), queries[index].data] as const] : []))),
      legacy: new Set(sources.flatMap((source, index) => (!queries[index]?.data && queries[index]?.error && /unknown|not found|no handler|unsupported/i.test(queries[index].error.message) ? [sourceKey(source)] : []))),
    }),
    [sources.map(sourceKey).join(","), ...queries.map((query) => query.data ?? query.error)],
  );
}

// The tab's rows through the device's inbox filter.
export function useFilteredInboxRows(page: InboxPage, sources: readonly Source[], excluded?: ReadonlySet<string>): FilteredInboxRows {
  const tab = page === "updates" ? "inbox" : page;
  const split = useSplitInbox() && tab === "inbox";
  const catalogs = useFilterCatalogs(sources);
  const list = useInboxRows(tab, sources, catalogs);
  const listId = inboxListId(tab, sources);
  const side = split ? page === "updates" ? "updates" : "needs" : "all";
  const all = useMemoBy(() => {
    let rows = list.rows;
    if (split) {
      let kept = pinned.get(listId);
      if (!kept) pinned.set(listId, (kept = new Map()));
      rows = keepSide(rows, side === "needs", kept);
    }
    return excluded?.size ? rows.filter((row) => !excluded.has(row.key)) : rows;
  }, [list.rows, side, listId, excluded]);
  const olderSources = split ? [...new Set(list.rows.filter((row) => row.olderInbox).map(sourceKey))] : [];
  const prefs = useInboxFilters();
  const filters = shownFilters(prefs.filters, { sources: sources.map(sourceKey), catalogs: catalogs.bySource }, all);
  const me = meBySource(catalogs.bySource);
  const viewId = `${listId}#${side}#${filterSignature(filters)}`;
  const rows = useMemoBy(() => {
    let kept = keptRows.get(viewId);
    if (!kept) keptRows.set(viewId, (kept = new Set()));
    return keepMatching(all, filters, tab, kept, Date.now(), me);
  }, [all, viewId, tab, catalogs]);
  return { ...list, loading: list.loading || !prefs.ready, rows, all, olderSources, prefs, filters, filtered: isFilteredOn(filters, tab), catalogs, viewId };
}

type Change = "read" | "unread" | "archive" | "snooze" | "unsnooze" | "unarchive";

const CLI_ACTION = { read: "read", unread: "unread", archive: "done", snooze: "snooze", unsnooze: "unsnooze", unarchive: "unarchive" } as const;

// The tab each action takes a row out of.
const LEAVES: Partial<Record<Change, InboxTab>> = { archive: "inbox", snooze: "inbox", unsnooze: "snoozed", unarchive: "archived" };

// These bring a row into the Inbox list, which may not hold it yet; the server's count settles them.
const ENTERS = new Set<Change>(["unsnooze", "unarchive"]);

type ActedRow = Pick<HostRow, "hostId" | "connection" | "issueId" | "notificationId" | "identifier">;

// What Undo (Z) reverses: the last archive, snooze or read/unread toggle made through the plugin
// this session. Opening a row marks it read too, but that is not something to undo.
const UNDO: Partial<Record<Change, Change>> = { archive: "unarchive", snooze: "unsnooze", read: "unread", unread: "read" };
let lastChange: { row: ActedRow; change: Change } | null = null;

// The Inbox tab's entries a row's archive or snooze took out, so Undo puts them back at once instead
// of waiting for the host's list (issue #151). Per row, until it is restored.
const takenOut = new Map<string, InboxListEntry[]>();

// What a bulk action over some rows did on one source.
export interface BulkOutcome {
  source: Source;
  rows: HostRow[];
  ok: boolean;
  error?: string;
}

// Actions go to the row's own host. Bulk actions run on every shown host.
export function useInboxActions() {
  const queryClient = useQueryClient();
  const toast = useToast();

  function settle(source: Source) {
    void queryClient.invalidateQueries({ queryKey: keyFor(source, "inbox-list") });
    void queryClient.invalidateQueries({ queryKey: keyFor(source, "inbox-count") });
  }

  // The rail's badge reads its own count query; move it with the Inbox list so the two agree
  // until the server's answer arrives.
  function syncCount(source: Source) {
    const list = queryClient.getQueryData<InboxListEntry[]>(listKey(source, "inbox"));
    if (list) queryClient.setQueryData(keyFor(source, "inbox-count"), { unread: unreadEntries(list) });
  }

  // `undoable`: Z can take it back. Archive and snooze always can.
  function act(row: ActedRow, change: Change, until: Until | null = null, undoable = change === "archive" || change === "snooze") {
    if (undoable && UNDO[change]) lastChange = { row, change };
    const source = sourceOf(row);
    const key = rowKey(row.hostId, row.issueId, row.connection);
    const leaves = LEAVES[change];
    if (leaves === "inbox") {
      forgetPlaceBack(key);
      const entries = queryClient.getQueryData<InboxListEntry[]>(listKey(source, "inbox"))?.filter((entry) => entry.issueId === row.issueId);
      if (entries?.length) takenOut.set(key, entries);
    }
    if (ENTERS.has(change)) {
      // Undo, or Unarchive / Unsnooze from their tabs: the row goes back where it was (inbox-order.ts).
      placeBack(key);
      const entries = takenOut.get(key);
      takenOut.delete(key);
      if (entries) queryClient.setQueryData<InboxListEntry[]>(listKey(source, "inbox"), (current) => current && (current.some((entry) => entry.issueId === row.issueId) ? current : [...current, ...entries]));
    }
    if (leaves) queryClient.setQueryData<InboxListEntry[]>(listKey(source, leaves), (current) => current && afterAction(current, row.issueId, "remove"));
    else queryClient.setQueryData<InboxListEntry[]>(listKey(source, "inbox"), (current) => current && afterAction(current, row.issueId, change as "read" | "unread"));
    if (!ENTERS.has(change)) syncCount(source);
    return callOn(source, inboxActionRpc, { issueId: row.issueId, notificationId: row.notificationId, action: CLI_ACTION[change], until: until?.preset ?? null, ...(until ? { at: until.at } : {}) })
      .then(() => true)
      .catch((error: Error) => (toast.error(`Couldn't update ${row.identifier || "the ticket"}: ${error.message}`), false))
      .finally(() => settle(source));
  }

  function bulk(action: BulkAction, sources: readonly Source[]) {
    for (const source of sources) {
      queryClient.setQueryData<InboxListEntry[]>(listKey(source, "inbox"), (current) => current && afterBulk(current, action));
      syncCount(source);
      callOn(source, inboxBulkRpc, { action })
        .catch((error: Error) => toast.error(`Couldn't update the inbox: ${error.message}`))
        .finally(() => settle(source));
    }
  }

  // A bulk action over some rows (issue #138: the ones the filters show), each to its own host.
  // Resolves with what each source did, so the list can say where it worked and retry only where it
  // failed (a failed source's rows come back with its refetch).
  function bulkRows(action: "read" | "archive", rows: readonly HostRow[]): Promise<BulkOutcome[]> {
    const bySource = new Map<string, { source: Source; rows: HostRow[] }>();
    for (const row of rows) {
      const source = sourceOf(row);
      const group = bySource.get(sourceKey(source)) ?? { source, rows: [] };
      group.rows.push(row);
      bySource.set(sourceKey(source), group);
    }
    const outcomes: Promise<BulkOutcome>[] = [];
    for (const { source, rows: some } of bySource.values()) {
      const ids = new Set(some.map((row) => row.issueId));
      queryClient.setQueryData<InboxListEntry[]>(listKey(source, "inbox"), (current) => current && afterRows(current, ids, action));
      syncCount(source);
      // The RPC takes up to 200 rows at a time.
      const picked = some.map((row) => ({ issueId: row.issueId, notificationId: row.notificationId }));
      const calls: Promise<unknown>[] = [];
      for (let at = 0; at < picked.length; at += 200) calls.push(callOn(source, inboxBulkRowsRpc, { action, rows: picked.slice(at, at + 200) }));
      outcomes.push(Promise.all(calls)
        .then((): BulkOutcome => ({ source, rows: some, ok: true }))
        .catch((error: Error): BulkOutcome => ({ source, rows: some, ok: false, error: error.message }))
        .finally(() => settle(source)));
    }
    return Promise.all(outcomes);
  }

  // Reverses the last undoable change; returns its row, or null when there is nothing to undo.
  function undo(): ActedRow | null {
    const last = lastChange;
    const reverse = last && UNDO[last.change];
    if (!last || !reverse) return null;
    lastChange = null;
    if (last.change === "archive" || last.change === "snooze") takeBack(last.row, last.change);
    else act(last.row, reverse, null, false);
    return last.row;
  }

  // The Undo button of an archive or snooze: reverses it, and Z then has nothing left to undo for it.
  // Multica's unsnooze leaves the ticket unread (unarchive keeps its read state); a ticket read when
  // it was snoozed is read again after, so Undo puts it back as it was.
  function restore(row: ActedRow, change: "archive" | "snooze") {
    if (lastChange && lastChange.change === change && rowKey(lastChange.row.hostId, lastChange.row.issueId, lastChange.row.connection) === rowKey(row.hostId, row.issueId, row.connection)) lastChange = null;
    takeBack(row, change);
  }

  function takeBack(row: ActedRow, change: Change) {
    const wasRead = change === "snooze" && (takenOut.get(rowKey(row.hostId, row.issueId, row.connection))?.every((entry) => entry.read) ?? false);
    const back = act(row, UNDO[change]!, null, false);
    if (wasRead) void back.then((ok) => ok && act(row, "read", null, false));
  }

  return { act, bulk, bulkRows, undo, restore };
}

// Unread tickets per shown host, and in all.
export function useUnreadCounts(sources: readonly Source[]): { total: number; updates: number; byHost: Map<string, number> } {
  useLiveSources(sources);
  const queries = useQueries({
    queries: sources.map((source) => ({
      queryKey: keyFor(source, "inbox-count"),
      queryFn: () => callOn(source, inboxCountRpc, {}),
      refetchInterval: liveStateOf(source).live ? (false as const) : 60_000,
    })),
  });
  const split = useSplitInbox();
  const lists = useQueries({
    queries: (split ? sources : []).map((source) => ({
      queryKey: listKey(source, "inbox"),
      queryFn: () => callOn(source, inboxListRpc, { filter: "inbox" }),
      staleTime: 60_000,
      refetchInterval: liveStateOf(source).live ? (false as const) : 60_000,
    })),
  });
  let updates = 0;
  const byHost = new Map<string, number>();
  for (const [index, source] of sources.entries()) {
    const entries = lists[index]?.data;
    let count = queries[index]?.data?.unread ?? 0;
    if (entries) {
      count = 0;
      for (const entry of entries) if (!entry.read) {
        if (sortRow(entry).reason) count++;
        else updates++;
      }
    }
    byHost.set(source.hostId, count);
  }
  return { total: [...byHost.values()].reduce((sum, count) => sum + count, 0), updates, byHost };
}
