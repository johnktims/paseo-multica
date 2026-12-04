import type { PluginTheme } from "@getpaseo/plugin";
import { Icon } from "@getpaseo/plugin/client/ui";
import { Pressable, Text } from "react-native";

interface ValueDropdownProps {
  theme: PluginTheme;
  value: string;
  accessibilityLabel: string;
  open: boolean;
  busy: boolean;
  onPress(): void;
}

export function ValueDropdown({ theme, value, accessibilityLabel, open, busy, onPress }: ValueDropdownProps) {
  const { colors } = theme;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel}
      accessibilityState={{ expanded: open, busy }}
      onPress={onPress}
      hitSlop={4}
      style={({ pressed }) => ({
        flex: 1,
        flexDirection: "row",
        alignItems: "center",
        gap: 6,
        paddingHorizontal: 10,
        paddingVertical: 6,
        borderRadius: 6,
        borderWidth: 1,
        borderColor: open ? colors.accent : colors.border,
        backgroundColor: pressed ? colors.surface2 : colors.surface1,
      })}
    >
      <Text numberOfLines={1} style={{ flex: 1, color: colors.foreground }}>
        {busy ? "Saving…" : value}
      </Text>
      <Icon name={open ? "ChevronUp" : "ChevronDown"} size={16} color={colors.foregroundMuted} />
    </Pressable>
  );
}
