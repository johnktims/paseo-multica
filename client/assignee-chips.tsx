import type { PluginTheme } from "@getpaseo/plugin";
import { useRpc } from "@getpaseo/plugin/client";
import { useQuery } from "@tanstack/react-query";
import { Pressable, ScrollView, Text } from "react-native";
import { whoamiRpc, type IssueCard } from "../shared/contracts";
import { assigneeOptions, matchesAssignees, type Me } from "./assignee-filter";
import { updateViewPrefs, useViewPrefs } from "./view-prefs";

export function useMe(): Me | undefined {
  const whoami = useRpc(whoamiRpc);
  return useQuery({ queryKey: ["multica", "whoami"], queryFn: () => whoami({}), staleTime: Infinity }).data;
}

export function useAssigneeFilter(issues: IssueCard[] | undefined, me: Me | undefined, alwaysKeep?: string): IssueCard[] | undefined {
  const { assignees } = useViewPrefs().prefs;
  if (!issues || !me) return undefined;
  return issues.filter((issue) => issue.id === alwaysKeep || matchesAssignees(issue, assignees, me));
}

export function AssigneeChips({ theme, issues, me, onToggle }: { theme: PluginTheme; issues: IssueCard[]; me: Me; onToggle?(): void }) {
  const { colors } = theme;
  const { assignees } = useViewPrefs().prefs;
  return (
    <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 6 }}>
      {assigneeOptions(issues, me).map((option) => {
        const selected = assignees.includes(option.key);
        return (
          <Pressable
            key={option.key}
            accessibilityRole="checkbox"
            accessibilityLabel={`Assignee ${option.label}`}
            accessibilityState={{ checked: selected }}
            onPress={() => {
              updateViewPrefs({ assignees: selected ? assignees.filter((key) => key !== option.key) : [...assignees, option.key] });
              onToggle?.();
            }}
            style={{
              paddingHorizontal: 10,
              paddingVertical: 6,
              borderRadius: 999,
              borderWidth: 1,
              borderColor: selected ? colors.accent : colors.border,
              backgroundColor: selected ? colors.surface2 : colors.surface1,
            }}
          >
            <Text style={{ color: selected ? colors.foreground : colors.foregroundMuted }}>{option.label}</Text>
          </Pressable>
        );
      })}
    </ScrollView>
  );
}
