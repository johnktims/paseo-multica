import type { PluginTheme } from "@getpaseo/plugin";
import { Icon } from "@getpaseo/plugin/client/ui";
import { useState, type ReactNode } from "react";
import { ActivityIndicator, Pressable, Text, View } from "react-native";
import type { issueRpc, RunEntry } from "../shared/contracts";
import { AssigneeOptions } from "./assignee-picker";
import { formatTime } from "./format";
import { StatusOptions } from "./status-picker";
import { Avatar } from "./ticket-activity";
import { TicketDetails } from "./ticket-details";
import { formatTokens, isActive, runDuration } from "./ticket-timeline";

type Issue = (typeof issueRpc)["output"]["_output"];

const RUN_STATE_ICONS: Record<string, string> = { queued: "Clock", completed: "CircleCheck", failed: "CircleX", cancelled: "CircleSlash" };

export function statusColor(theme: PluginTheme, category: string): string {
  const { colors } = theme;
  if (category === "in_progress") return colors.statusWarning;
  if (category === "in_review" || category === "done") return colors.statusSuccess;
  if (category === "blocked") return colors.statusDanger;
  return colors.foregroundMuted;
}

function Row({ theme, label, open, onPress, children }: { theme: PluginTheme; label: string; open: boolean; onPress(): void; children: ReactNode }) {
  const { colors } = theme;
  return (
    <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
      <Text style={{ width: 84, color: colors.foregroundMuted, fontSize: 13 }}>{label}</Text>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={`Change ${label.toLowerCase()}`}
        accessibilityState={{ expanded: open }}
        onPress={onPress}
        hitSlop={4}
        style={({ pressed }) => ({
          flex: 1,
          flexDirection: "row",
          alignItems: "center",
          gap: 6,
          paddingHorizontal: 6,
          paddingVertical: 3,
          marginLeft: -6,
          borderRadius: 6,
          backgroundColor: open || pressed ? colors.surface2 : "transparent",
        })}
      >
        {children}
      </Pressable>
    </View>
  );
}

// Status, assignee and the ticket's fields, then the execution log and who created it. The ticket
// page shows it as a side panel on wide layouts and as a collapsible section on phones.
export function TicketProperties({ theme, issue, runs, now }: { theme: PluginTheme; issue: Issue; runs: RunEntry[]; now: number }) {
  const { colors } = theme;
  const [open, setOpen] = useState<"status" | "assignee" | null>(null);
  const toggle = (picker: "status" | "assignee") => setOpen(open === picker ? null : picker);
  const newestFirst = [...runs].reverse();
  return (
    <View style={{ gap: 12 }}>
      <Row theme={theme} label="Status" open={open === "status"} onPress={() => toggle("status")}>
        <View style={{ width: 9, height: 9, borderRadius: 5, backgroundColor: statusColor(theme, issue.statusCategory) }} />
        <Text numberOfLines={1} style={{ color: colors.foreground, fontSize: 13 }}>
          {issue.statusName}
        </Text>
      </Row>
      {open === "status" && <StatusOptions theme={theme} issueId={issue.id} currentKey={issue.statusKey} projectId={issue.projectId} onDone={() => setOpen(null)} />}
      <Row theme={theme} label="Assignee" open={open === "assignee"} onPress={() => toggle("assignee")}>
        {issue.assigneeName ? (
          <>
            <Avatar theme={theme} name={issue.assigneeName} agent={issue.assigneeType === "agent"} size={18} />
            <Text numberOfLines={1} style={{ flex: 1, color: colors.foreground, fontSize: 13 }}>
              {issue.assigneeName}
            </Text>
          </>
        ) : (
          <Text style={{ color: colors.foregroundMuted, fontSize: 13 }}>Unassigned</Text>
        )}
      </Row>
      {open === "assignee" && (
        <AssigneeOptions
          theme={theme}
          issueId={issue.id}
          statusCategory={issue.statusCategory}
          assigneeId={issue.assigneeId}
          agents={issue.agents}
          onDone={() => setOpen(null)}
        />
      )}
      <TicketDetails theme={theme} issue={issue} wide={false} panel />

      <View style={{ height: 1, backgroundColor: colors.border, marginVertical: 4 }} />
      <Text style={{ color: colors.foreground, fontWeight: "600", fontSize: 13 }}>Execution log</Text>
      {newestFirst.length === 0 && <Text style={{ color: colors.foregroundMuted, fontSize: 13 }}>No runs yet.</Text>}
      {newestFirst.map((run) => {
        const active = isActive(run);
        const duration = runDuration(run, now);
        const detail = active
          ? run.status === "queued"
            ? "Queued"
            : duration
          : [duration, run.tokens !== null ? formatTokens(run.tokens) : null].filter(Boolean).join(" · ");
        return (
          <View key={run.id} accessibilityLabel={`${run.trigger}, ${run.agentName}, ${run.status}`} style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
            {active && run.status !== "queued" ? (
              <ActivityIndicator size="small" color={colors.accent} style={{ width: 14, height: 14, transform: [{ scale: 0.7 }] }} />
            ) : (
              <Icon name={RUN_STATE_ICONS[run.status] ?? "Circle"} size={14} color={run.status === "failed" ? colors.statusDanger : colors.foregroundMuted} />
            )}
            <Text numberOfLines={1} style={{ flex: 1, color: colors.foreground, fontSize: 13 }}>
              {run.trigger}
              <Text style={{ color: colors.foregroundMuted }}> · {run.agentName}</Text>
            </Text>
            {detail ? <Text style={{ color: colors.foregroundMuted, fontSize: 12, fontVariant: ["tabular-nums"] }}>{detail}</Text> : null}
          </View>
        );
      })}

      <View style={{ height: 1, backgroundColor: colors.border, marginVertical: 4 }} />
      <Text style={{ color: colors.foregroundMuted, fontSize: 12 }}>
        {issue.details.createdBy ? `Created by ${issue.details.createdBy} · ` : "Created "}
        {formatTime(issue.details.createdAt)}
      </Text>
      <Text style={{ color: colors.foregroundMuted, fontSize: 12 }}>Updated {formatTime(issue.details.updatedAt)}</Text>
    </View>
  );
}
