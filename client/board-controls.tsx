import type { PluginTheme } from "@getpaseo/plugin";
import { Icon } from "@getpaseo/plugin/client/ui";
import { useState } from "react";
import { Pressable, Text, View } from "react-native";
import { BOARD_VIEWS, type BoardViewName } from "../shared/contracts";
import { Avatar } from "./avatar";
import { VIEW_LABELS, workingChipText } from "./views";

const VIEW_ICONS: Record<BoardViewName, string> = { all: "LayoutGrid", mine: "UserRound", working: "Activity" };

// "All issues ▾": a small menu of the board's views, anchored under the button.
export function ViewSwitcher({ theme, view, onChange }: { theme: PluginTheme; view: BoardViewName; onChange(view: BoardViewName): void }) {
  const { colors } = theme;
  const [open, setOpen] = useState(false);
  return (
    <View style={{ zIndex: 30 }}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={`View: ${VIEW_LABELS[view]}`}
        accessibilityState={{ expanded: open }}
        onPress={() => setOpen(!open)}
        hitSlop={4}
        style={({ pressed }) => ({
          flexDirection: "row",
          alignItems: "center",
          gap: 4,
          height: 30,
          paddingLeft: 10,
          paddingRight: 6,
          borderRadius: 6,
          borderWidth: 1,
          borderColor: open ? colors.accent : colors.border,
          backgroundColor: pressed ? colors.surface2 : colors.surface1,
        })}
      >
        <Text numberOfLines={1} style={{ color: colors.foreground, fontSize: 13, fontWeight: "600" }}>
          {VIEW_LABELS[view]}
        </Text>
        <Icon name={open ? "ChevronUp" : "ChevronDown"} size={14} color={colors.foregroundMuted} />
      </Pressable>
      {open && (
        <View
          accessibilityRole="menu"
          style={{
            position: "absolute",
            top: 34,
            left: 0,
            minWidth: 170,
            paddingVertical: 4,
            borderRadius: 8,
            borderWidth: 1,
            borderColor: colors.border,
            backgroundColor: colors.surface1,
            elevation: 6,
            shadowColor: colors.foreground,
            shadowOpacity: 0.12,
            shadowRadius: 8,
            shadowOffset: { width: 0, height: 2 },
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
                  gap: 8,
                  paddingHorizontal: 10,
                  paddingVertical: 8,
                  backgroundColor: pressed ? colors.surface2 : "transparent",
                })}
              >
                <Icon name={VIEW_ICONS[option]} size={14} color={colors.foregroundMuted} />
                <Text style={{ flex: 1, color: colors.foreground, fontSize: 13 }}>{VIEW_LABELS[option]}</Text>
                {selected && <Icon name="Check" size={14} color={colors.accent} />}
              </Pressable>
            );
          })}
        </View>
      )}
    </View>
  );
}

// "N working" with the busiest agent's avatar; "1 waiting · 2 working" when an agent is waiting on
// you (its count in the warning colour). Tapping it toggles the Working view.
export function WorkingChip({ theme, count, waiting = 0, agentName, selected, onPress }: { theme: PluginTheme; count: number; waiting?: number; agentName?: string; selected: boolean; onPress(): void }) {
  const { colors } = theme;
  if (count + waiting === 0) return null;
  const text = workingChipText(count, waiting);
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={selected ? `${text}, show all issues` : `${text}, show them`}
      accessibilityState={{ selected }}
      onPress={onPress}
      hitSlop={4}
      style={({ pressed }) => ({
        flexDirection: "row",
        alignItems: "center",
        gap: 5,
        height: 30,
        paddingLeft: 5,
        paddingRight: 9,
        borderRadius: 999,
        borderWidth: 1,
        borderColor: selected ? colors.accent : waiting > 0 ? colors.statusWarning : colors.border,
        backgroundColor: pressed || selected ? colors.surface2 : colors.surface1,
      })}
    >
      <Avatar theme={theme} name={agentName ?? "•"} size={18} />
      {waiting > 0 ? (
        <>
          <Text style={{ color: colors.statusWarning, fontSize: 12, fontWeight: "600" }}>{waiting}</Text>
          <Text style={{ color: colors.statusWarning, fontSize: 12 }}>{count > 0 ? "waiting ·" : "waiting"}</Text>
        </>
      ) : null}
      {count > 0 ? (
        <>
          <Text style={{ color: colors.foreground, fontSize: 12, fontWeight: "600" }}>{count}</Text>
          <Text style={{ color: colors.foregroundMuted, fontSize: 12 }}>working</Text>
        </>
      ) : null}
    </Pressable>
  );
}
