import type { PluginTheme } from "@getpaseo/plugin";
import { useRpc, useKey } from "./source";
import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { Text, View } from "react-native";
import { issueRpc, type IssueCard } from "../shared/contracts";
import { AssigneeOptions } from "./assignee-picker";
import { StatusOptions } from "./status-picker";
import { ValueDropdown } from "./value-dropdown";
import { COLUMN_LABELS } from "./board";
import { activityOf } from "./activity";
import { ActivityBadge } from "./activity-badge";
import { font, space, weight } from "./tokens";
import { paletteOf } from "./palette";

interface TicketHeaderProps {
  theme: PluginTheme;
  ticket: IssueCard;
}

export function TicketHeader({ theme, ticket }: TicketHeaderProps) {
  const qk = useKey();
  const colors = paletteOf(theme);
  const getIssue = useRpc(issueRpc);
  const detail = useQuery({ queryKey: qk("issue", ticket.id), queryFn: () => getIssue({ id: ticket.id }) }).data;
  const live = detail ?? ticket;
  const [open, setOpen] = useState<"status" | "assignee" | null>(null);
  const toggle = (picker: "status" | "assignee") => setOpen(open === picker ? null : picker);
  const status = [
    COLUMN_LABELS[live.statusCategory] ?? live.statusCategory,
    live.statusName !== live.statusCategory && live.statusName !== COLUMN_LABELS[live.statusCategory] ? live.statusName : null,
  ]
    .filter(Boolean)
    .join(" · ");
  return (
    <View style={{ gap: space[2.5] }}>
      <View style={{ flexDirection: "row", alignItems: "center", gap: space[2] }}>
        <Text style={{ flex: 1, color: colors.textMuted, ...font.caption }}>
          {ticket.identifier}
          {live.priority !== "none" ? ` · ${live.priority}` : ""}
        </Text>
        <ActivityBadge theme={theme} activity={activityOf(live)} showName />
      </View>
      <Text numberOfLines={2} style={{ color: colors.text, ...font.heading, fontWeight: weight.semibold }}>
        {ticket.title}
      </Text>
      <View style={{ flexDirection: "row", gap: space[2] }}>
        <ValueDropdown
          theme={theme}
          icon="CircleDot"
          accessibilityLabel="Change status"
          value={status}
          open={open === "status"}
          onPress={() => toggle("status")}
        />
        <ValueDropdown
          theme={theme}
          icon="User"
          accessibilityLabel="Change assignee"
          value={live.assigneeName ?? "Unassigned"}
          open={open === "assignee"}
          onPress={() => toggle("assignee")}
        />
      </View>
      {open === "status" && (
        <StatusOptions theme={theme} issueId={ticket.id} currentKey={live.statusKey} projectId={live.projectId} onDone={() => setOpen(null)} />
      )}
      {open === "assignee" && (
        <AssigneeOptions
          theme={theme}
          issueId={ticket.id}
          statusCategory={live.statusCategory}
          assigneeId={live.assigneeId}
          agents={detail?.agents ?? []}
          onDone={() => setOpen(null)}
        />
      )}
    </View>
  );
}
