import type { PluginTheme } from "@getpaseo/plugin";
import { useRpc, useKey } from "./source";
import { Loading } from "@getpaseo/plugin/client/ui";
import { useQuery } from "@tanstack/react-query";
import { Text, View } from "react-native";
import { issueRpc } from "../shared/contracts";
import { formatTime } from "./format";
import { IssueChat, type BackgroundSending } from "./issue-chat";
import { TicketDetails } from "./ticket-details";
import { TicketPrs } from "./ticket-prs";
import { font, radii, space, weight } from "./tokens";
import { paletteOf } from "./palette";
import { LinkedMarkdown } from "./link-chips";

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
  const colors = paletteOf(theme);
  const getIssue = useRpc(issueRpc);
  const query = useQuery({ queryKey: qk("issue", issueId), queryFn: () => getIssue({ id: issueId }) });
  const issue = query.data;

  return (
    <View style={{ gap: space[3] }}>
      {query.isPending && <Loading />}
      {query.error && <Text style={{ ...font.body, color: colors.danger }}>{query.error.message}</Text>}
      {issue && (
        <>
          <TicketDetails theme={theme} issue={issue} wide={true} />
          <TicketPrs theme={theme} issueId={issue.id} onOpenPr={onOpenPr} />
          {issue.description ? <LinkedMarkdown theme={theme}>{issue.description}</LinkedMarkdown> : null}
          <Text style={{ ...font.body, color: colors.text, fontWeight: weight.semibold }}>Recent runs</Text>
          {issue.runs.length === 0 && <Text style={{ ...font.body, color: colors.textMuted }}>No runs yet.</Text>}
          {issue.runs.map((run) => (
            <View key={run.id} style={{ padding: space[2], borderRadius: radii.md, backgroundColor: colors.surface, gap: space[0.5] }}>
              <Text style={{ ...font.body, color: colors.text }}>
                {run.agentName} · {run.status}
                {run.startedAt ? ` · ${formatTime(run.startedAt)}` : ""}
              </Text>
              {run.summary ? (
                <Text numberOfLines={2} style={{ color: colors.textMuted, ...font.caption }}>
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
