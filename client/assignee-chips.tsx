import type { PluginTheme } from "@getpaseo/plugin";
import { useRpc, useKey } from "./source";
import { Icon } from "@getpaseo/plugin/client/ui";
import { Modal } from "./modal";
import { useQuery } from "@tanstack/react-query";
import { useMemo, useState } from "react";
import { useIsLocal } from "./local";
import { Pressable, ScrollView, Text, View } from "react-native";
import { whoamiRpc, type IssueCard } from "../shared/contracts";
import { assigneeOptions, DEFAULT_ASSIGNEE_FILTER, matchesAssignees, selectedKeys, type Me } from "./assignee-filter";
import { useUpdateViewPrefs, useViewPrefs } from "./view-prefs";
import { font, heights, iconSize, radii, space } from "./tokens";
import { paletteOf } from "./palette";
import { TapFace } from "./tap-target";

export function useMe(): Me | undefined {
  const qk = useKey();
  const whoami = useRpc(whoamiRpc);
  const local = useIsLocal();
  const me = useQuery({ queryKey: qk("whoami"), queryFn: () => whoami({}), staleTime: Infinity }).data;
  return useMemo(() => (me ? { ...me, local } : undefined), [me, local]);
}

export function useAssigneeFilter(issues: IssueCard[] | undefined, me: Me | undefined, alwaysKeep?: string): IssueCard[] | undefined {
  const { assignees } = useViewPrefs().prefs;
  if (!issues || !me) return undefined;
  return issues.filter((issue) => issue.id === alwaysKeep || matchesAssignees(issue, assignees, me));
}

export function AssigneeChips({ theme, issues, me, onToggle, wrap = false }: { theme: PluginTheme; issues: IssueCard[]; me: Me; onToggle?(): void; wrap?: boolean }) {
  const updateViewPrefs = useUpdateViewPrefs();
  const colors = paletteOf(theme);
  const { assignees } = useViewPrefs().prefs;
  const options = assigneeOptions(issues, me);
  const current = selectedKeys(assignees, options);
  const chips = options.map((option) => {
    const selected = current.includes(option.key);
    return (
      <Pressable
        key={option.key}
        accessibilityRole="checkbox"
        accessibilityLabel={`Assignee ${option.label}`}
        accessibilityState={{ checked: selected }}
        onPress={() => {
          updateViewPrefs({ assignees: selected ? current.filter((key) => key !== option.key) : [...current, option.key] });
          onToggle?.();
        }}
        style={{
          paddingHorizontal: space[2.5],
          paddingVertical: space[1.5],
          borderRadius: radii.full,
          borderWidth: 1,
          borderColor: selected ? colors.selectedBorder : colors.border,
          backgroundColor: selected ? colors.selected : colors.surface,
        }}
      >
        <Text style={{ ...font.body, color: selected ? colors.text : colors.textMuted }}>{option.label}</Text>
      </Pressable>
    );
  });
  if (wrap) return <View style={{ flexDirection: "row", flexWrap: "wrap", gap: space[1.5] }}>{chips}</View>;
  return (
    <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: space[1.5] }}>
      {chips}
    </ScrollView>
  );
}

// The board's single filter button: opens the assignee chips in a sheet (phone) or dialog (wide).
// Marked with an accent dot while it hides someone. `updated` ("Updated 03:29 AM", when the board
// last loaded) is its hint and the dialog's first line; the header has no room for it.
export function AssigneeFilterButton({ theme, issues, me, updated, compact = false }: { theme: PluginTheme; issues: IssueCard[]; me: Me; updated?: string; compact?: boolean }) {
  const updateViewPrefs = useUpdateViewPrefs();
  const colors = paletteOf(theme);
  const [open, setOpen] = useState(false);
  const { assignees } = useViewPrefs().prefs;
  const options = assigneeOptions(issues, me);
  const current = selectedKeys(assignees, options);
  const narrowed = options.some((option) => !current.includes(option.key));
  const action = (label: string, onPress: () => void) => (
    <Pressable
      accessibilityRole="button"
      onPress={onPress}
      style={({ pressed }) => ({ paddingHorizontal: space[2.5], paddingVertical: space[1.5], borderRadius: radii.md, backgroundColor: pressed ? colors.pressed : "transparent" })}
    >
      <Text style={{ ...font.body, color: colors.link }}>{label}</Text>
    </Pressable>
  );
  return (
    <>
      <TapFace
        compact={compact}
        accessibilityRole="button"
        accessibilityLabel={narrowed ? "Filter by assignee, filtered" : "Filter by assignee"}
        accessibilityHint={updated}
        onPress={() => setOpen(true)}
        hitSlop={4}
        // At the end of the phone's row: it reaches over the row's gap and into the page's margin, so the
        // button is drawn in line with the cards' edge.
        style={{ alignItems: "center", marginLeft: -space[1], marginRight: -space[2] }}
        face={(pressed) => ({
          width: heights.button,
          height: heights.button,
          alignItems: "center",
          justifyContent: "center",
          borderRadius: radii.md,
          borderWidth: 1,
          borderColor: narrowed ? colors.selectedBorder : colors.border,
          backgroundColor: pressed ? colors.pressed : colors.surface,
        })}
      >
        <Icon name="ListFilter" size={iconSize.md} color={narrowed ? colors.brand : colors.textMuted} />
      </TapFace>
      <Modal title="Filter by assignee" icon={<Icon name="ListFilter" size={iconSize.lg} color={colors.text} />} open={open} onOpenChange={setOpen}>
        <Modal.Content style={{ backgroundColor: colors.dialog }}>
          {updated ? <Text style={{ ...font.caption, color: colors.textMuted }}>Board {updated.charAt(0).toLowerCase() + updated.slice(1)}</Text> : null}
          <AssigneeChips theme={theme} issues={issues} me={me} wrap />
          <View style={{ flexDirection: "row", justifyContent: "flex-end", gap: space[1] }}>
            {action("Everyone", () => updateViewPrefs({ assignees: null }))}
            {action("Reset", () => updateViewPrefs({ assignees: DEFAULT_ASSIGNEE_FILTER }))}
          </View>
        </Modal.Content>
      </Modal>
    </>
  );
}
