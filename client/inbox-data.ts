import { useRpc } from "@getpaseo/plugin/client";
import { useToast } from "@getpaseo/plugin/client/ui";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { inboxActionRpc, inboxBulkRpc, inboxListRpc, type INBOX_FILTERS, type InboxListEntry } from "../shared/contracts";
import { afterAction, afterBulk, toRows, type BulkAction, type InboxRow } from "./inbox-list";
import { useLiveUpdates } from "./live";

export type InboxFilter = (typeof INBOX_FILTERS)[number];
export type Until = "1h" | "3h" | "1d" | "3d" | "1w";

const listKey = (filter: InboxFilter) => ["multica", "inbox-list", filter];

export function useInboxRows(filter: InboxFilter) {
  const getList = useRpc(inboxListRpc);
  const query = useQuery({ queryKey: listKey(filter), queryFn: () => getList({ filter }), refetchInterval: useLiveUpdates().live ? false : 30_000 });
  return { query, rows: query.data ? toRows(query.data) : [] };
}

type Change = "read" | "unread" | "archive" | "snooze" | "unsnooze" | "unarchive";

const CLI_ACTION = { read: "read", unread: "unread", archive: "done", snooze: "snooze", unsnooze: "unsnooze", unarchive: "unarchive" } as const;

// The tab each action takes a row out of.
const LEAVES: Partial<Record<Change, InboxFilter>> = { archive: "inbox", snooze: "inbox", unsnooze: "snoozed", unarchive: "archived" };

export function useInboxActions() {
  const runAction = useRpc(inboxActionRpc);
  const runBulk = useRpc(inboxBulkRpc);
  const queryClient = useQueryClient();
  const toast = useToast();

  function settle() {
    void queryClient.invalidateQueries({ queryKey: ["multica", "inbox-list"] });
    void queryClient.invalidateQueries({ queryKey: ["multica", "inbox-count"] });
  }

  function act(row: Pick<InboxRow, "issueId" | "notificationId" | "identifier">, change: Change, until: Until | null = null) {
    const leaves = LEAVES[change];
    if (leaves) queryClient.setQueryData<InboxListEntry[]>(listKey(leaves), (current) => current && afterAction(current, row.issueId, "remove"));
    else queryClient.setQueryData<InboxListEntry[]>(listKey("inbox"), (current) => current && afterAction(current, row.issueId, change as "read" | "unread"));
    runAction({ issueId: row.issueId, notificationId: row.notificationId, action: CLI_ACTION[change], until })
      .catch((error: Error) => toast.error(`Couldn't update ${row.identifier || "the ticket"}: ${error.message}`))
      .finally(settle);
  }

  function bulk(action: BulkAction) {
    queryClient.setQueryData<InboxListEntry[]>(listKey("inbox"), (current) => current && afterBulk(current, action));
    runBulk({ action })
      .catch((error: Error) => toast.error(`Couldn't update the inbox: ${error.message}`))
      .finally(settle);
  }

  return { act, bulk };
}
