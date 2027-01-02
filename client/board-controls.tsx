import type { PluginTheme } from "@getpaseo/plugin";
import { Icon } from "@getpaseo/plugin/client/ui";
import { useState } from "react";
import { Pressable, Text, View } from "react-native";
import { BOARD_VIEWS, type BoardViewName } from "../shared/contracts";
import { Avatar } from "./avatar";
import { VIEW_LABELS, workingChipText } from "./views";
import { font, heights, iconSize, radii, space, weight } from "./tokens";
import { paletteOf } from "./palette";
import { TAP_SIZE, TapFace } from "./tap-target";

const VIEW_ICONS: Record<BoardViewName, string> = { all: "LayoutGrid", mine: "UserRound", working: "Activity" };

// "All issues ▾": a small menu of the board's views, anchored under the button.
export function ViewSwitcher({ theme, view, compact = false, onChange }: { theme: PluginTheme; view: BoardViewName; compact?: boolean; onChange(view: BoardViewName): void }) {
  const colors = paletteOf(theme);
  const [open, setOpen] = useState(false);
  return (
    <View style={{ zIndex: 30 }}>
      <TapFace
        compact={compact}
        accessibilityRole="button"
        accessibilityLabel={`View: ${VIEW_LABELS[view]}`}
        accessibilityState={{ expanded: open }}
        onPress={() => setOpen(!open)}
        hitSlop={4}
        face={(pressed) => ({
          flexDirection: "row",
          alignItems: "center",
          gap: space[1],
          height: heights.button,
          paddingLeft: space[2.5],
          paddingRight: space[1.5],
          borderRadius: radii.md,
          borderWidth: 1,
          borderColor: open ? colors.selectedBorder : colors.border,
          backgroundColor: pressed ? colors.pressed : colors.surface,
        })}
      >
        <Text numberOfLines={1} style={{ color: colors.text, ...font.label, fontWeight: weight.semibold }}>
          {VIEW_LABELS[view]}
        </Text>
        <Icon name={open ? "ChevronUp" : "ChevronDown"} size={iconSize.sm} color={colors.textMuted} />
      </TapFace>
      {open && (
        <View
          accessibilityRole="menu"
          style={{
            position: "absolute",
            // 6 under the button as drawn.
            top: (compact ? (TAP_SIZE + heights.button) / 2 : heights.button) + 6,
            left: 0,
            minWidth: 170,
            paddingVertical: space[1],
            borderRadius: radii.lg,
            borderWidth: 1,
            borderColor: colors.border,
            backgroundColor: colors.popover,
            ...colors.popoverShadow,
          }}
        >
          {BOARD_VIEWS.map((option) => {
            const selected = option === view;
            return (
              <Pressable
                key={option}
                accessibilityRole="menuitem"
                accessibilityLabel={`Show ${VIEW_LABELS[option]}`}
                accessibilityState={{ selected }}
                onPress={() => {
                  setOpen(false);
                  onChange(option);
                }}
                style={({ pressed }) => ({
                  flexDirection: "row",
                  alignItems: "center",
                  gap: space[2],
                  paddingHorizontal: space[2.5],
                  paddingVertical: space[2],
                  backgroundColor: pressed ? colors.pressed : "transparent",
                })}
              >
                <Icon name={VIEW_ICONS[option]} size={iconSize.sm} color={colors.textMuted} />
                <Text style={{ flex: 1, color: colors.text, ...font.label }}>{VIEW_LABELS[option]}</Text>
                {selected && <Icon name="Check" size={iconSize.sm} color={colors.checkMark} />}
              </Pressable>
            );
          })}
        </View>
      )}
    </View>
  );
}

// "N working" with the busiest agent's avatar; "1 waiting · 2 working" when an agent is waiting on
// you (its count in the warning colour). Tapping it toggles the Working view. `compact` (a phone's
// status-tab row, issue #154): the avatar and the count of agents at work, with a warning dot when one
// waits on you, so the status tabs keep the row; its label still says it all. `tap`: a phone's 44 pt
// target around it (a squeezed wide header is `compact` too, without it).
export function WorkingChip({ theme, count, waiting = 0, agentName, selected, compact = false, tap = false, onPress }: { theme: PluginTheme; count: number; waiting?: number; agentName?: string; selected: boolean; compact?: boolean; tap?: boolean; onPress(): void }) {
  const colors = paletteOf(theme);
  if (count + waiting === 0) return null;
  const text = workingChipText(count, waiting);
  return (
    <TapFace
      compact={tap}
      accessibilityRole="button"
      accessibilityLabel={selected ? `${text}, show all issues` : `${text}, show them`}
      accessibilityState={{ selected }}
      onPress={onPress}
      hitSlop={4}
      face={(pressed) => ({
        flexDirection: "row",
        alignItems: "center",
        gap: space[1],
        height: heights.button,
        paddingLeft: space[1],
        paddingRight: space[2],
        borderRadius: radii.full,
        borderWidth: 1,
        borderColor: selected ? colors.selectedBorder : waiting > 0 ? colors.warning : colors.border,
        backgroundColor: pressed || selected ? colors.selected : colors.surface,
      })}
    >
      <Avatar theme={theme} name={agentName ?? "•"} size={18} />
      {compact ? (
        <>
          {waiting > 0 ? <View style={{ width: 6, height: 6, borderRadius: radii.full, backgroundColor: colors.warning }} /> : null}
          <Text style={{ color: waiting > 0 ? colors.warningText : colors.text, ...font.caption, fontWeight: weight.semibold }}>{count + waiting}</Text>
        </>
      ) : (
        <>
          {waiting > 0 ? (
            <>
              <Text style={{ color: colors.warningText, ...font.caption, fontWeight: weight.semibold }}>{waiting}</Text>
              <Text style={{ color: colors.warningText, ...font.caption }}>{count > 0 ? "waiting ·" : "waiting"}</Text>
            </>
          ) : null}
          {count > 0 ? (
            <>
              <Text style={{ color: colors.text, ...font.caption, fontWeight: weight.semibold }}>{count}</Text>
              <Text style={{ color: colors.textMuted, ...font.caption }}>working</Text>
            </>
          ) : null}
        </>
      )}
    </TapFace>
  );
}
