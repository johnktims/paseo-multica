import type { PluginTheme } from "@getpaseo/plugin";
import { useRpc, useKey } from "./source";
import { Loading, Markdown } from "@getpaseo/plugin/client/ui";
import { useQuery } from "@tanstack/react-query";
import { Text, View } from "react-native";
import { issueRpc } from "../shared/contracts";
import { formatTime } from "./format";
import { IssueChat, type BackgroundSending } from "./issue-chat";
import { TicketDetails } from "./ticket-details";
import { TicketPrs } from "./ticket-prs";
import { font, radii, space, weight } from "./tokens";

interface IssueDetailProps {
  theme: PluginTheme;
  issueId: string;
  onRevealComposer(): void;
  onScrollToView(target: View): void;
  background?: BackgroundSending;
  onOpenPr(repo: string, number: number): void;
}

export function IssueDetail({ theme, issueId, onRevealComposer, onScrollToView, background, onOpenPr }: IssueDetailProps) {
  const qk = useKey();
  const { colors } = theme;
  const getIssue = useRpc(issueRpc);
  const query = useQuery({ queryKey: qk("issue", issueId), queryFn: () => getIssue({ id: issueId }) });
  const issue = query.data;

  return (
    <View style={{ gap: space[3] }}>
      {query.isPending && <Loading />}
      {query.error && <Text style={{ ...font.body, color: colors.statusDanger }}>{query.error.message}</Text>}
      {issue && (
        <>
          <TicketDetails theme={theme} issue={issue} wide={true} />
          <TicketPrs theme={theme} issueId={issue.id} onOpenPr={onOpenPr} />
          {issue.description ? <Markdown>{issue.description}</Markdown> : null}
          <Text style={{ ...font.body, color: colors.foreground, fontWeight: weight.semibold }}>Recent runs</Text>
          {issue.runs.length === 0 && <Text style={{ ...font.body, color: colors.foregroundMuted }}>No runs yet.</Text>}
          {issue.runs.map((run) => (
            <View key={run.id} style={{ padding: space[2], borderRadius: radii.md, backgroundColor: colors.surface1, gap: space[0.5] }}>
              <Text style={{ ...font.body, color: colors.foreground }}>
                {run.agentName} · {run.status}
                {run.startedAt ? ` · ${formatTime(run.startedAt)}` : ""}
              </Text>
              {run.summary ? (
                <Text numberOfLines={2} style={{ color: colors.foregroundMuted, ...font.caption }}>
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
