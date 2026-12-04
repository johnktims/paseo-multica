import type { PluginOpenScreenInput, PluginScreenProps } from "@getpaseo/plugin/client";
import { useRpc } from "@getpaseo/plugin/client";
import { Loading, useToast } from "@getpaseo/plugin/client/ui";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Text, View } from "react-native";
import { addCommentRpc, issuesRpc, treeRpc } from "../shared/contracts";
import type { QueuedReply } from "./issue-chat";
import { parseSelection, projectIdsFor, selectionKey } from "./picker";
import { QueueView } from "./queue-view";
import { sendInBackground } from "./session";
import { useViewPrefs } from "./view-prefs";

export function IssueScreen({ theme, layout, params, openScreen }: PluginScreenProps & { openScreen(input: PluginOpenScreenInput): void }) {
  const selection = parseSelection(params.scope);
  const getTree = useRpc(treeRpc);
  const getIssues = useRpc(issuesRpc);
  const postComment = useRpc(addCommentRpc);
  const queryClient = useQueryClient();
  const toast = useToast();

  const prefs = useViewPrefs();
  const tree = useQuery({ queryKey: ["multica", "tree"], queryFn: () => getTree({}) });
  const projectIds = tree.data ? projectIdsFor(tree.data, selection) : undefined;
  const issues = useQuery({
    queryKey: ["multica", "issues", selectionKey(selection)],
    queryFn: () => getIssues({ projectIds: projectIds ?? null }),
    enabled: projectIds !== undefined,
  });

  function sendReply(reply: QueuedReply) {
    sendInBackground(
      reply,
      () => postComment({ issueId: reply.issueId, content: reply.content, parentId: reply.parentId }),
      (message) => toast.error(`A reply didn't send: ${message}`),
      () => void queryClient.invalidateQueries({ queryKey: ["multica", "comments", reply.issueId] }),
    );
  }

  const error = tree.error ?? issues.error;

  if (params.issueId && issues.data && prefs.ready) {
    return (
      <QueueView
        scope={selectionKey(selection)}
        theme={theme}
        issues={issues.data}
        initialIssueId={params.issueId}
        onSendReply={sendReply}
        compact={layout.compact}
        onRefresh={() => issues.refetch()}
        onOpenPr={(repo, number, issueId) => openScreen({ screenId: "pr", params: { repo, number: String(number), issueId } })}
      />
    );
  }

  return (
    <View style={{ flex: 1, padding: layout.compact ? 12 : 24, gap: 12, backgroundColor: theme.colors.surface0 }}>
      {error && <Text style={{ color: theme.colors.statusDanger }}>{error.message}</Text>}
      {!params.issueId && <Text style={{ color: theme.colors.statusDanger }}>No ticket selected.</Text>}
      {params.issueId && !error && <Loading />}
    </View>
  );
}
