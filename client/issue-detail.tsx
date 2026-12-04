import type { PluginTheme } from "@getpaseo/plugin";
import { useRpc } from "@getpaseo/plugin/client";
import { Loading, Markdown } from "@getpaseo/plugin/client/ui";
import { useQuery } from "@tanstack/react-query";
import { Text, View } from "react-native";
import { issueRpc } from "../shared/contracts";
import { AssigneePicker } from "./assignee-picker";
import { COLUMN_LABELS } from "./board";
import { formatTime } from "./format";
import { IssueChat, type BackgroundSending } from "./issue-chat";

interface IssueDetailProps {
  theme: PluginTheme;
  issueId: string;
  onRevealComposer(): void;
  onScrollToView(target: View): void;
  background?: BackgroundSending;
}

export function IssueDetail({ theme, issueId, onRevealComposer, onScrollToView, background }: IssueDetailProps) {
  const { colors } = theme;
  const getIssue = useRpc(issueRpc);
  const query = useQuery({ queryKey: ["multica", "issue", issueId], queryFn: () => getIssue({ id: issueId }) });
  const issue = query.data;

  return (
    <View style={{ gap: 12 }}>
      {query.isPending && <Loading />}
      {query.error && <Text style={{ color: colors.statusDanger }}>{query.error.message}</Text>}
      {issue && (
        <>
          <Text style={{ color: colors.foregroundMuted }}>{issue.identifier}</Text>
          <Text style={{ color: colors.foreground, fontSize: 18, fontWeight: "600" }}>{issue.title}</Text>
          <Text style={{ color: colors.foregroundMuted }}>
            {[
              COLUMN_LABELS[issue.statusCategory] ?? issue.statusCategory,
              issue.statusName !== issue.statusCategory ? issue.statusName : null,
              issue.priority !== "none" ? issue.priority : null,
            ]
              .filter(Boolean)
              .join(" · ")}
          </Text>
          <AssigneePicker
            theme={theme}
            issueId={issue.id}
            statusCategory={issue.statusCategory}
            assigneeId={issue.assigneeId}
            assigneeName={issue.assigneeName}
            agents={issue.agents}
          />
          {issue.description ? <Markdown>{issue.description}</Markdown> : null}
          <Text style={{ color: colors.foreground, fontWeight: "600" }}>Recent runs</Text>
          {issue.runs.length === 0 && <Text style={{ color: colors.foregroundMuted }}>No runs yet.</Text>}
          {issue.runs.map((run) => (
            <View key={run.id} style={{ padding: 8, borderRadius: 6, backgroundColor: colors.surface1, gap: 2 }}>
              <Text style={{ color: colors.foreground }}>
                {run.agentName} · {run.status}
                {run.startedAt ? ` · ${formatTime(run.startedAt)}` : ""}
              </Text>
              {run.summary ? (
                <Text numberOfLines={2} style={{ color: colors.foregroundMuted, fontSize: 12 }}>
                  {run.summary}
                </Text>
              ) : null}
            </View>
          ))}
          <IssueChat theme={theme} issueId={issue.id} onRevealComposer={onRevealComposer} onScrollToView={onScrollToView} background={background} />
        </>
      )}
    </View>
  );
}
