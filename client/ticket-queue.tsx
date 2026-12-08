import type { PluginTheme } from "@getpaseo/plugin";
import type { PluginOpenScreenInput } from "@getpaseo/plugin/client";
import { useRpc, useKey, useSource, sourceParams } from "./source";
import { useOpener } from "./open-on";
import { Loading, useToast } from "@getpaseo/plugin/client/ui";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Text, View } from "react-native";
import { addCommentRpc, issuesRpc, treeRpc } from "../shared/contracts";
import type { QueuedReply } from "./issue-chat";
import { parseSelection, projectIdsFor, selectionKey } from "./picker";
import { useLiveUpdates } from "./live";
import { QueueView } from "./queue-view";
import { sendInBackground } from "./session";
import { TicketScreen } from "./ticket-screen";
import { useViewPrefs } from "./view-prefs";

export const INBOX_LIST_SCOPE = "inbox-list";
export const INBOX_TICKET_SCOPE = "inbox-ticket";

interface TicketQueueProps {
  theme: PluginTheme;
  compact: boolean;
  scope: string | undefined;
  issueId: string | undefined;
  // The ticket key the host already shows in its title.
  hostKey?: string;
  openScreen(input: PluginOpenScreenInput): void;
  // On its own wide screen, the ticket page gets a back button to the board.
  backToBoard?: boolean;
}

export function TicketQueue(props: TicketQueueProps) {
  useLiveUpdates();
  return <TicketQueueBody {...props} />;
}

function TicketQueueBody({ theme, compact, scope, issueId, hostKey, openScreen, backToBoard }: TicketQueueProps) {
  const source = useSource();
  const opener = useOpener(openScreen);
  const qk = useKey();
  const params = { scope, issueId };
  const layout = { compact };
  const selection = parseSelection(params.scope);
  const getTree = useRpc(treeRpc);
  const getIssues = useRpc(issuesRpc);
  const postComment = useRpc(addCommentRpc);
  const queryClient = useQueryClient();
  const toast = useToast();

  const prefs = useViewPrefs();
  const tree = useQuery({ queryKey: qk("tree"), queryFn: () => getTree({}), });
  const projectIds = tree.data ? projectIdsFor(tree.data, selection) : undefined;
  const issues = useQuery({
    queryKey: qk("issues", selectionKey(selection)),
    queryFn: () => getIssues({ projectIds: projectIds ?? null }),
    enabled: projectIds !== undefined,
  });
  function sendReply(reply: QueuedReply) {
    sendInBackground(
      reply,
      () => postComment({ issueId: reply.issueId, content: reply.content, parentId: reply.parentId }),
      (message) => toast.error(`Couldn't send a reply: ${message}`),
      () => {
        void queryClient.invalidateQueries({ queryKey: qk("comments", reply.issueId) });
      },
    );
  }

  // A ticket from the board, search or the sidebar's last ticket: the full ticket page.
  if (params.issueId) {
    return (
      <TicketScreen
        key={params.issueId}
        theme={theme}
        compact={layout.compact}
        scope={selectionKey(selection)}
        issueId={params.issueId}
        hostKey={hostKey}
        issues={issues.data}
        onBack={backToBoard ? () => opener.open(opener.here, { screenId: "board" }) : undefined}
        openScreen={openScreen}
      />
    );
  }

  const list = issues.data;
  const error = tree.error ?? issues.error;
  const initialIssueId = list?.[0]?.id ?? "";

  if (list && prefs.ready && initialIssueId) {
    return (
      <QueueView
        scope={selectionKey(selection)}
        theme={theme}
        issues={list}
        initialIssueId={initialIssueId}
        onSendReply={sendReply}
        compact={layout.compact}
        onRefresh={() => issues.refetch()}
        onOpenPr={(repo, number, issueId) => opener.open(source.hostId, { screenId: "pr", params: { repo, number: String(number), issueId, ...sourceParams(source) } })}
      />
    );
  }

  return (
    <View style={{ flex: 1, padding: layout.compact ? 12 : 24, gap: 12, backgroundColor: theme.colors.surface0 }}>
      {error && <Text style={{ color: theme.colors.statusDanger }}>{error.message}</Text>}
      {list && list.length === 0 ? <Text style={{ color: theme.colors.foregroundMuted }}>No tickets here.</Text> : !error && <Loading />}
    </View>
  );
}
