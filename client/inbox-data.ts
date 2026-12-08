import { useToast } from "@getpaseo/plugin/client/ui";
import { useQueries, useQueryClient } from "@tanstack/react-query";
import { inboxActionRpc, inboxBulkRpc, inboxCountRpc, inboxListRpc, type INBOX_FILTERS, type InboxListEntry } from "../shared/contracts";
import { mergeNewestFirst } from "./host-selection";
import { afterAction, afterBulk, tagRows, toRows, type BulkAction, type HostRow, type InboxRow } from "./inbox-list";
import { liveStateOf, useLiveSources } from "./live";
import { callOn, keyFor, type Source, sourceOf } from "./source";

export type InboxFilter = (typeof INBOX_FILTERS)[number];
export type Until = "1h" | "3h" | "1d" | "3d" | "1w";

// A ticket on a host (and one of its connections).
export interface TicketRef extends Source {
  issueId: string;
  // The ticket key, when the opener knows it (a phone's screen title).
  identifier?: string;
}

const listKey = (source: Source, filter: InboxFilter) => keyFor(source, "inbox-list", filter);

export interface InboxRows {
  // Every shown host's rows in one list, newest first.
  rows: HostRow[];
  // True until every host has answered once.
  loading: boolean;
  refreshing: boolean;
  errors: { hostId: string; message: string }[];
  refetch(): void;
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
    refreshing: queries.some((query) => query.isRefetching),
    errors: queries.flatMap((query, index) => (query.error ? [{ hostId: sources[index].hostId, message: query.error.message }] : [])),
    refetch: () => queries.forEach((query) => void query.refetch()),
  };
}

type Change = "read" | "unread" | "archive" | "snooze" | "unsnooze" | "unarchive";

const CLI_ACTION = { read: "read", unread: "unread", archive: "done", snooze: "snooze", unsnooze: "unsnooze", unarchive: "unarchive" } as const;

// The tab each action takes a row out of.
const LEAVES: Partial<Record<Change, InboxFilter>> = { archive: "inbox", snooze: "inbox", unsnooze: "snoozed", unarchive: "archived" };

// Actions go to the row's own host. Bulk actions run on every shown host.
export function useInboxActions() {
  const queryClient = useQueryClient();
  const toast = useToast();

  function settle(source: Source) {
    void queryClient.invalidateQueries({ queryKey: keyFor(source, "inbox-list") });
    void queryClient.invalidateQueries({ queryKey: keyFor(source, "inbox-count") });
  }

  function act(row: Pick<HostRow, "hostId" | "connection" | "issueId" | "notificationId" | "identifier">, change: Change, until: Until | null = null) {
    const source = sourceOf(row);
    const leaves = LEAVES[change];
    if (leaves) queryClient.setQueryData<InboxListEntry[]>(listKey(source, leaves), (current) => current && afterAction(current, row.issueId, "remove"));
    else queryClient.setQueryData<InboxListEntry[]>(listKey(source, "inbox"), (current) => current && afterAction(current, row.issueId, change as "read" | "unread"));
    callOn(source, inboxActionRpc, { issueId: row.issueId, notificationId: row.notificationId, action: CLI_ACTION[change], until })
      .catch((error: Error) => toast.error(`Couldn't update ${row.identifier || "the ticket"}: ${error.message}`))
      .finally(() => settle(source));
  }

  function bulk(action: BulkAction, sources: readonly Source[]) {
    for (const source of sources) {
      queryClient.setQueryData<InboxListEntry[]>(listKey(source, "inbox"), (current) => current && afterBulk(current, action));
      callOn(source, inboxBulkRpc, { action })
        .catch((error: Error) => toast.error(`Couldn't update the inbox: ${error.message}`))
        .finally(() => settle(source));
    }
  }

  return { act, bulk };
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
