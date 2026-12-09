import { useToast } from "@getpaseo/plugin/client/ui";
import { useQueries, useQueryClient } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { inboxActionRpc, inboxBulkRpc, inboxCountRpc, inboxListRpc, type INBOX_FILTERS, type InboxListEntry } from "../shared/contracts";
import { mergeNewestFirst } from "./host-selection";
import { afterAction, afterBulk, tagRows, toRows, unreadEntries, type BulkAction, type HostRow, type InboxRow } from "./inbox-list";
import { liveStateOf, useLiveSources } from "./live";
import { callOn, keyFor, type Source, sourceOf } from "./source";

export type InboxFilter = (typeof INBOX_FILTERS)[number];
export type Until = "1h" | "3h" | "1d" | "3d" | "1w";

// A ticket on a host (and one of its connections).
export interface TicketRef extends Source {
  issueId: string;
  // The ticket key, when the opener knows it (a phone's screen title).
  identifier?: string;
  // Its title, when known: a phone's screen title reads "LUM-1 · Retry failed card payments".
  title?: string;
}

// "Archived LUM-6." with Undo, for ten seconds after archiving or snoozing from an open ticket. It
// lives outside any screen so that it survives moving on to the next ticket's screen.
export const UNDO_TOAST_MS = 10_000;
export interface UndoToast {
  text: string;
  undo(): void;
  until: number;
}
let undoToast: UndoToast | null = null;
const undoListeners = new Set<() => void>();
function setUndoToast(next: UndoToast | null) {
  undoToast = next;
  for (const listener of undoListeners) listener();
}
export function showUndoToast(text: string, undo: () => void) {
  setUndoToast({ text, undo, until: Date.now() + UNDO_TOAST_MS });
}
export function dismissUndoToast() {
  setUndoToast(null);
}
export function useUndoToast(): UndoToast | null {
  const [, rerender] = useState(0);
  useEffect(() => {
    const listener = () => rerender((n) => n + 1);
    undoListeners.add(listener);
    return () => void undoListeners.delete(listener);
  }, []);
  const current = undoToast;
  useEffect(() => {
    if (!current) return;
    const timer = setTimeout(() => undoToast === current && setUndoToast(null), Math.max(0, current.until - Date.now()));
    return () => clearTimeout(timer);
  }, [current]);
  return current && current.until > Date.now() ? current : null;
}

const listKey = (source: Source, filter: InboxFilter) => keyFor(source, "inbox-list", filter);

export interface InboxRows {
  // Every shown host's rows in one list, newest first.
  rows: HostRow[];
  // True until every host has answered once.
  loading: boolean;
  errors: { hostId: string; message: string }[];
  refetch(): Promise<unknown>;
}

// One `inbox list` per shown host, merged.
export function useInboxRows(filter: InboxFilter, sources: readonly Source[]): InboxRows {
  useLiveSources(sources);
  const queries = useQueries({
    queries: sources.map((source) => ({
      queryKey: listKey(source, filter),
      queryFn: () => callOn(source, inboxListRpc, { filter }),
      refetchInterval: liveStateOf(source).live ? (false as const) : 30_000,
    })),
  });
  const lists = sources.map((source, index) => ({ ...source, items: queries[index]?.data ? toRows(queries[index].data) : [] }));
  const rows = mergeNewestFirst(lists, (row: InboxRow) => row.at).flatMap(({ hostId, connection, item }) => tagRows(hostId, [item], connection));
  return {
    rows,
    loading: queries.some((query) => query.data === undefined && !query.error),
    errors: queries.flatMap((query, index) => (query.error ? [{ hostId: sources[index].hostId, message: query.error.message }] : [])),
    refetch: () => Promise.all(queries.map((query) => query.refetch())),
  };
}

type Change = "read" | "unread" | "archive" | "snooze" | "unsnooze" | "unarchive";

const CLI_ACTION = { read: "read", unread: "unread", archive: "done", snooze: "snooze", unsnooze: "unsnooze", unarchive: "unarchive" } as const;

// The tab each action takes a row out of.
const LEAVES: Partial<Record<Change, InboxFilter>> = { archive: "inbox", snooze: "inbox", unsnooze: "snoozed", unarchive: "archived" };

// These bring a row into the Inbox list, which may not hold it yet; the server's count settles them.
const ENTERS = new Set<Change>(["unsnooze", "unarchive"]);

type ActedRow = Pick<HostRow, "hostId" | "connection" | "issueId" | "notificationId" | "identifier">;

// What Undo (Z) reverses: the last archive, snooze or read/unread toggle made through the plugin
// this session. Opening a row marks it read too, but that is not something to undo.
const UNDO: Partial<Record<Change, Change>> = { archive: "unarchive", snooze: "unsnooze", read: "unread", unread: "read" };
let lastChange: { row: ActedRow; change: Change } | null = null;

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
    const leaves = LEAVES[change];
    if (leaves) queryClient.setQueryData<InboxListEntry[]>(listKey(source, leaves), (current) => current && afterAction(current, row.issueId, "remove"));
    else queryClient.setQueryData<InboxListEntry[]>(listKey(source, "inbox"), (current) => current && afterAction(current, row.issueId, change as "read" | "unread"));
    if (!ENTERS.has(change)) syncCount(source);
    callOn(source, inboxActionRpc, { issueId: row.issueId, notificationId: row.notificationId, action: CLI_ACTION[change], until })
      .catch((error: Error) => toast.error(`Couldn't update ${row.identifier || "the ticket"}: ${error.message}`))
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

  // Reverses the last undoable change; returns its row, or null when there is nothing to undo.
  function undo(): ActedRow | null {
    const last = lastChange;
    const reverse = last && UNDO[last.change];
    if (!last || !reverse) return null;
    lastChange = null;
    act(last.row, reverse, null, false);
    return last.row;
  }

  return { act, bulk, undo };
}

// Unread tickets per shown host, and in all.
export function useUnreadCounts(sources: readonly Source[]): { total: number; byHost: Map<string, number> } {
  useLiveSources(sources);
  const queries = useQueries({
    queries: sources.map((source) => ({
      queryKey: keyFor(source, "inbox-count"),
      queryFn: () => callOn(source, inboxCountRpc, {}),
      refetchInterval: liveStateOf(source).live ? (false as const) : 60_000,
    })),
  });
  const byHost = new Map(sources.map((source, index) => [source.hostId, queries[index]?.data?.unread ?? 0]));
  return { total: [...byHost.values()].reduce((sum, count) => sum + count, 0), byHost };
}
