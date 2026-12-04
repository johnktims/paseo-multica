import type { PluginTheme } from "@getpaseo/plugin";
import { useState } from "react";
import { Pressable, ScrollView, Text, View } from "react-native";
import type { IssueCard } from "../shared/contracts";
import { COLUMN_LABELS, groupByCategory } from "./board";

const DESKTOP_COLUMN_WIDTH = 280;
const PREFERRED_PHONE_COLUMN = "in_progress";

interface BoardViewProps {
  theme: PluginTheme;
  compact: boolean;
  issues: IssueCard[];
  showDone: boolean;
  onOpenIssue(id: string): void;
}

function Card({ theme, issue, onPress }: { theme: PluginTheme; issue: IssueCard; onPress(): void }) {
  const { colors } = theme;
  const customStatus = issue.statusName !== issue.statusCategory && issue.statusName !== COLUMN_LABELS[issue.statusCategory];
  const details = [
    issue.assigneeName ? `@${issue.assigneeName}` : "Unassigned",
    issue.priority !== "none" ? issue.priority : null,
    customStatus ? issue.statusName : null,
    issue.blockedCount > 0 ? `blocked by ${issue.blockedCount}` : null,
  ].filter(Boolean);
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`${issue.identifier}: ${issue.title}`}
      onPress={onPress}
      style={{
        padding: 10,
        marginBottom: 8,
        borderRadius: 8,
        borderWidth: 1,
        borderColor: colors.border,
        backgroundColor: colors.surface1,
        gap: 4,
      }}
    >
      <Text style={{ color: colors.foregroundMuted, fontSize: 12 }}>{issue.identifier}</Text>
      <Text style={{ color: colors.foreground }}>{issue.title}</Text>
      <Text style={{ color: issue.blockedCount > 0 ? colors.statusWarning : colors.foregroundMuted, fontSize: 12 }}>
        {details.join(" · ")}
      </Text>
    </Pressable>
  );
}

export function BoardView({ theme, compact, issues, showDone, onOpenIssue }: BoardViewProps) {
  const { colors } = theme;
  const columns = groupByCategory(issues, showDone);
  const [activeCategory, setActiveCategory] = useState<string | null>(null);
  const cards = (column: (typeof columns)[number]) =>
    column.issues.map((issue) => <Card key={issue.id} theme={theme} issue={issue} onPress={() => onOpenIssue(issue.id)} />);

  if (compact) {
    const active =
      columns.find((column) => column.category === activeCategory) ??
      columns.find((column) => column.category === PREFERRED_PHONE_COLUMN && column.issues.length > 0) ??
      columns.find((column) => column.issues.length > 0) ??
      columns[0];
    return (
      <View style={{ gap: 12 }}>
        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 6 }}>
          {columns.map((column) => {
            const selected = column.category === active.category;
            return (
              <Pressable
                key={column.category}
                accessibilityRole="tab"
                accessibilityState={{ selected }}
                onPress={() => setActiveCategory(column.category)}
                style={{
                  paddingHorizontal: 10,
                  paddingVertical: 6,
                  borderRadius: 999,
                  backgroundColor: selected ? colors.accent : colors.surface2,
                }}
              >
                <Text style={{ color: selected ? colors.accentForeground : colors.foreground }}>
                  {COLUMN_LABELS[column.category]} {column.issues.length}
                </Text>
              </Pressable>
            );
          })}
        </ScrollView>
        {active.issues.length === 0 ? (
          <Text style={{ color: colors.foregroundMuted }}>No issues.</Text>
        ) : (
          cards(active)
        )}
      </View>
    );
  }

  return (
    <ScrollView horizontal contentContainerStyle={{ gap: 12, alignItems: "flex-start" }}>
      {columns.map((column) => (
        <View key={column.category} style={{ width: DESKTOP_COLUMN_WIDTH }}>
          <Text style={{ color: colors.foregroundMuted, fontWeight: "600", marginBottom: 8 }}>
            {COLUMN_LABELS[column.category]} ({column.issues.length})
          </Text>
          {cards(column)}
        </View>
      ))}
    </ScrollView>
  );
}
