import type { PluginTheme } from "@getpaseo/plugin";
import type { PluginOpenScreenInput } from "@getpaseo/plugin/client";
import { useRpc } from "@getpaseo/plugin/client";
import { Loading, useToast } from "@getpaseo/plugin/client/ui";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { Pressable, Text, View } from "react-native";
import { InboxList } from "./inbox-list-view";
import { addCommentRpc, inboxActionRpc, inboxQueueRpc, issuesRpc, treeRpc, type InboxQueueEntry } from "../shared/contracts";
import type { InboxMove } from "./inbox-strip";
import type { QueuedReply } from "./issue-chat";
import { parseSelection, projectIdsFor, selectionKey } from "./picker";
import { useLiveUpdates } from "./live";
import { QueueView } from "./queue-view";
import { sendInBackground } from "./session";
import { TicketScreen } from "./ticket-screen";
import { useViewPrefs } from "./view-prefs";

export const INBOX_SCOPE = "inbox";
export const INBOX_LIST_SCOPE = "inbox-list";

interface TicketQueueProps {
  theme: PluginTheme;
  compact: boolean;
  scope: string | undefined;
  issueId: string | undefined;
  openScreen(input: PluginOpenScreenInput): void;
  // On its own wide screen, the ticket page gets a back button to the board.
  backToBoard?: boolean;
}

export function TicketQueue(props: TicketQueueProps) {
  useLiveUpdates();
  return props.scope === INBOX_LIST_SCOPE ? <InboxHost {...props} /> : <TicketQueueBody {...props} />;
}

// The inbox list opens tickets and the unread queue on their own screen on phones; in the wide
// dialog it swaps them in place, with a way back.
function InboxHost({ theme, compact, openScreen }: TicketQueueProps) {
  const [inList, setInList] = useState<{ scope: string; issueId: string } | null>(null);
  const go = (target: { scope: string; issueId: string }) => (compact ? openScreen({ screenId: "issue", params: target }) : setInList(target));
  return inList ? (
    <View style={{ flex: 1, backgroundColor: theme.colors.surface0 }}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel="Back to inbox list"
        onPress={() => setInList(null)}
        style={{ paddingHorizontal: 24, paddingVertical: 10, borderBottomWidth: 1, borderBottomColor: theme.colors.border }}
      >
        <Text style={{ color: theme.colors.foregroundMuted }}>‹ Inbox</Text>
      </Pressable>
      <TicketQueue theme={theme} compact={compact} scope={inList.scope} issueId={inList.issueId} openScreen={openScreen} />
    </View>
  ) : (
    <InboxList
      theme={theme}
      compact={compact}
      onOpenTicket={(id) => go({ scope: "all", issueId: id })}
      onWorkThroughUnread={() => go({ scope: INBOX_SCOPE, issueId: "" })}
    />
  );
}

function TicketQueueBody({ theme, compact, scope, issueId, openScreen, backToBoard }: TicketQueueProps) {
  const params = { scope, issueId };
  const layout = { compact };
  const inboxMode = params.scope === INBOX_SCOPE;
  const selection = parseSelection(inboxMode ? "all" : params.scope);
  const getTree = useRpc(treeRpc);
  const getIssues = useRpc(issuesRpc);
  const getInbox = useRpc(inboxQueueRpc);
  const inboxAction = useRpc(inboxActionRpc);
  const postComment = useRpc(addCommentRpc);
  const queryClient = useQueryClient();
  const toast = useToast();

  const prefs = useViewPrefs();
  const tree = useQuery({ queryKey: ["multica", "tree"], queryFn: () => getTree({}), enabled: !inboxMode });
  const projectIds = tree.data ? projectIdsFor(tree.data, selection) : undefined;
  const issues = useQuery({
    queryKey: ["multica", "issues", selectionKey(selection)],
    queryFn: () => getIssues({ projectIds: projectIds ?? null }),
    enabled: !inboxMode && projectIds !== undefined,
  });
  const inbox = useQuery({
    queryKey: ["multica", "inbox-queue"],
    queryFn: () => getInbox({}),
    enabled: inboxMode,
    staleTime: Infinity,
    refetchOnWindowFocus: false,
  });

  function inBackground(work: Promise<unknown>, failure: string) {
    work
      .then(() => queryClient.invalidateQueries({ queryKey: ["multica", "inbox-count"] }))
      .catch((error: Error) => toast.error(`${failure}: ${error.message}`));
  }

  function markRead(issueId: string) {
    const entry = inbox.data?.find((candidate) => candidate.card.id === issueId);
    if (entry) inBackground(inboxAction({ issueId, notificationId: entry.notificationId, action: "read", until: null }), "Couldn't mark it read");
  }

  function sendReply(reply: QueuedReply) {
    sendInBackground(
      reply,
      () => postComment({ issueId: reply.issueId, content: reply.content, parentId: reply.parentId }),
      (message) => toast.error(`A reply didn't send: ${message}`),
      () => {
        void queryClient.invalidateQueries({ queryKey: ["multica", "comments", reply.issueId] });
        if (inboxMode) markRead(reply.issueId);
      },
    );
  }

  function moveInbox(entry: InboxQueueEntry, move: InboxMove) {
    const until = move.action === "snooze" ? move.until : null;
    inBackground(
      inboxAction({ issueId: entry.card.id, notificationId: entry.notificationId, action: move.action, until }),
      move.action === "done" ? "Couldn't archive it" : "Couldn't snooze it",
    );
  }

  // A ticket from the board, search or the sidebar's last ticket: the full ticket page.
  if (!inboxMode && params.issueId) {
    return (
      <TicketScreen
        key={params.issueId}
        theme={theme}
        compact={layout.compact}
        scope={selectionKey(selection)}
        issueId={params.issueId}
        issues={issues.data}
        onBack={backToBoard ? () => openScreen({ screenId: "board" }) : undefined}
        openScreen={openScreen}
      />
    );
  }

  const list = inboxMode ? inbox.data?.map((entry) => entry.card) : issues.data;
  const error = inboxMode ? inbox.error : (tree.error ?? issues.error);
  const initialIssueId = params.issueId || list?.[0]?.id || "";

  if (list && prefs.ready && (initialIssueId || inboxMode)) {
    return (
      <QueueView
        scope={inboxMode ? INBOX_SCOPE : selectionKey(selection)}
        theme={theme}
        issues={list}
        initialIssueId={initialIssueId}
        onSendReply={sendReply}
        compact={layout.compact}
        onRefresh={() => (inboxMode ? inbox.refetch() : issues.refetch())}
        onOpenPr={(repo, number, issueId) => openScreen({ screenId: "pr", params: { repo, number: String(number), issueId } })}
        inbox={inboxMode && inbox.data ? { entries: inbox.data, onMove: moveInbox } : undefined}
      />
    );
  }

  return (
    <View style={{ flex: 1, padding: layout.compact ? 12 : 24, gap: 12, backgroundColor: theme.colors.surface0 }}>
      {error && <Text style={{ color: theme.colors.statusDanger }}>{error.message}</Text>}
      {!params.issueId && !inboxMode && <Text style={{ color: theme.colors.statusDanger }}>No ticket selected.</Text>}
      {(params.issueId || inboxMode) && !error && <Loading />}
    </View>
  );
}
