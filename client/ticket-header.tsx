import type { PluginTheme } from "@getpaseo/plugin";
import { useRpc } from "@getpaseo/plugin/client";
import { useQuery } from "@tanstack/react-query";
import { Text, View } from "react-native";
import { issueRpc, type IssueCard } from "../shared/contracts";
import { AssigneePicker } from "./assignee-picker";
import { StatusPicker } from "./status-picker";
import { COLUMN_LABELS } from "./board";

interface TicketHeaderProps {
  theme: PluginTheme;
  ticket: IssueCard;
}

export function TicketHeader({ theme, ticket }: TicketHeaderProps) {
  const { colors } = theme;
  const getIssue = useRpc(issueRpc);
  const detail = useQuery({ queryKey: ["multica", "issue", ticket.id], queryFn: () => getIssue({ id: ticket.id }) }).data;
  const live = detail ?? ticket;
  const status = [
    COLUMN_LABELS[live.statusCategory] ?? live.statusCategory,
    live.statusName !== live.statusCategory && live.statusName !== COLUMN_LABELS[live.statusCategory] ? live.statusName : null,
  ]
    .filter(Boolean)
    .join(" · ");
  return (
    <View style={{ gap: 10 }}>
      <Text style={{ color: colors.foregroundMuted, fontSize: 12 }}>
        {ticket.identifier}
        {live.priority !== "none" ? ` · ${live.priority}` : ""}
      </Text>
      <Text numberOfLines={2} style={{ color: colors.foreground, fontSize: 16, fontWeight: "600" }}>
        {ticket.title}
      </Text>
      <StatusPicker theme={theme} issueId={ticket.id} label={status} currentKey={live.statusKey} projectId={live.projectId} />
      <AssigneePicker
        theme={theme}
        issueId={ticket.id}
        statusCategory={live.statusCategory}
        assigneeId={detail?.assigneeId ?? null}
        assigneeName={detail?.assigneeName ?? ticket.assigneeName}
        agents={detail?.agents ?? []}
      />
    </View>
  );
}
