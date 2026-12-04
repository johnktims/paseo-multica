import type { PluginTheme } from "@getpaseo/plugin";
import { useState, type ReactNode } from "react";
import { Text, View } from "react-native";
import type { issueRpc } from "../shared/contracts";
import { COLUMN_LABELS } from "./board";
import { formatTime } from "./format";

type Issue = (typeof issueRpc)["output"]["_output"];

const STATUS_LABELS: Record<string, string> = { ...COLUMN_LABELS, cancelled: "Cancelled" };

function Chip({ theme, label, color }: { theme: PluginTheme; label: string; color?: string }) {
  const { colors } = theme;
  return (
    <View
      style={{
        flexDirection: "row",
        alignItems: "center",
        gap: 5,
        paddingHorizontal: 8,
        paddingVertical: 2,
        borderRadius: 999,
        borderWidth: 1,
        borderColor: colors.border,
        backgroundColor: colors.surface1,
      }}
    >
      {color && <View style={{ width: 8, height: 8, borderRadius: 4, backgroundColor: color }} />}
      <Text style={{ color: colors.foreground, fontSize: 12 }}>{label}</Text>
    </View>
  );
}

export function TicketDetails({ theme, issue, wide }: { theme: PluginTheme; issue: Issue; wide: boolean }) {
  const { colors } = theme;
  const [width, setWidth] = useState(0);
  const { details } = issue;
  const twoColumns = wide && width > 520;
  const rows: [string, ReactNode][] = [];
  const text = (value: string) => <Text style={{ color: colors.foreground, fontSize: 13 }}>{value}</Text>;
  const chips = (items: { label: string; color?: string }[]) => (
    <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 4 }}>
      {items.map((item) => (
        <Chip key={item.label} theme={theme} label={item.label} color={item.color} />
      ))}
    </View>
  );

  if (issue.priority !== "none") rows.push(["Priority", text(issue.priority)]);
  if (details.labels.length) rows.push(["Labels", chips(details.labels.map((label) => ({ label: label.name, color: label.color })))]);
  if (details.project) rows.push(["Project", text(details.project)]);
  if (details.parent) rows.push(["Parent", text(`${details.parent.identifier} ${details.parent.title}`)]);
  if (details.subIssues > 0) rows.push(["Sub-issues", text(String(details.subIssues))]);
  if (details.blockedBy.length)
    rows.push(["Blocked by", chips(details.blockedBy.map((item) => ({ label: `${item.identifier} · ${STATUS_LABELS[item.status] ?? item.status}` })))]);
  if (details.blocking.length)
    rows.push(["Blocking", chips(details.blocking.map((item) => ({ label: `${item.identifier} · ${STATUS_LABELS[item.status] ?? item.status}` })))]);
  if (details.stage !== null) rows.push(["Stage", text(String(details.stage))]);
  if (details.startDate) rows.push(["Start", text(details.startDate)]);
  if (details.dueDate) rows.push(["Due", text(details.dueDate)]);
  for (const property of details.properties) rows.push([property.name, text(property.value)]);
  if (details.createdBy) rows.push(["Created by", text(details.createdBy)]);
  rows.push(["Created", text(formatTime(details.createdAt))]);
  rows.push(["Updated", text(formatTime(details.updatedAt))]);

  return (
    <View
      onLayout={(event) => setWidth(event.nativeEvent.layout.width)}
      style={{ flexDirection: "row", flexWrap: "wrap", rowGap: 8, columnGap: 16, padding: 10, borderRadius: 8, borderWidth: 1, borderColor: colors.border }}
    >
      {rows.map(([label, value]) => (
        <View key={label} style={{ width: twoColumns ? "47%" : "100%", flexDirection: "row", alignItems: "flex-start", gap: 8 }}>
          <Text style={{ width: 84, color: colors.foregroundMuted, fontSize: 13 }}>{label}</Text>
          <View style={{ flex: 1 }}>{value}</View>
        </View>
      ))}
    </View>
  );
}
