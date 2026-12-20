import type { PluginTheme } from "@getpaseo/plugin";
import { Icon } from "@getpaseo/plugin/client/ui";
import { Pressable, Text } from "react-native";
import { font, heights, iconSize, radii, space } from "./tokens";
import { paletteOf } from "./palette";

interface ValueDropdownProps {
  theme: PluginTheme;
  value: string;
  accessibilityLabel: string;
  icon: string;
  open: boolean;
  compact?: boolean;
  onPress(): void;
}

export function ValueDropdown({ theme, value, accessibilityLabel, icon, open, compact, onPress }: ValueDropdownProps) {
  const colors = paletteOf(theme);
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel}
      accessibilityValue={{ text: value }}
      accessibilityState={{ expanded: open }}
      onPress={onPress}
      hitSlop={4}
      style={({ pressed }) => ({
        flex: 1,
        minHeight: compact ? heights.tap : undefined,
        flexDirection: "row",
        alignItems: "center",
        gap: space[1.5],
        paddingHorizontal: space[2.5],
        paddingVertical: space[1.5],
        borderRadius: radii.md,
        borderWidth: 1,
        borderColor: open ? colors.selectedBorder : colors.border,
        backgroundColor: pressed ? colors.pressed : colors.surface,
      })}
    >
      <Icon name={icon} size={iconSize.sm} color={colors.textMuted} />
      <Text numberOfLines={1} style={{ ...font.body, flex: 1, color: colors.text }}>
        {value}
      </Text>
      <Icon name={open ? "ChevronUp" : "ChevronDown"} size={iconSize.md} color={colors.textMuted} />
    </Pressable>
  );
}
