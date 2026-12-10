// The one status mark, as the board draws it (Multica's look): backlog dotted, todo empty, in
// progress half full (amber), in review green, done a filled check (accent), blocked and cancelled
// a red slash. Every list, the properties and sub-issues use it.
import type { PluginTheme } from "@getpaseo/plugin";
import { Icon } from "@getpaseo/plugin/client/ui";
import { View } from "react-native";
import { paletteOf } from "./palette";

function statusLook(theme: PluginTheme, category: string): { icon: string; color: string } {
  const colors = paletteOf(theme);
  switch (category) {
    case "backlog":
      return { icon: "CircleDashed", color: colors.textMuted };
    case "in_progress":
      return { icon: "Contrast", color: colors.warning };
    case "in_review":
      return { icon: "CircleDot", color: colors.success };
    case "done":
      return { icon: "CircleCheck", color: colors.status.done };
    case "blocked":
    case "cancelled":
      return { icon: "CircleSlash", color: colors.danger };
    default:
      return { icon: "Circle", color: colors.textMuted };
  }
}

// `label` names the status for screen readers where the text beside it doesn't.
export function StatusIcon({ theme, category, label, size = 14 }: { theme: PluginTheme; category: string; label?: string; size?: number }) {
  const look = statusLook(theme, category);
  const a11y = label ? { accessibilityLabel: `Status: ${label}` } : { accessibilityElementsHidden: true, importantForAccessibility: "no-hide-descendants" as const };
  if (category === "done") {
    return (
      <View {...a11y} style={{ width: size, height: size, borderRadius: size / 2, backgroundColor: look.color, alignItems: "center", justifyContent: "center" }}>
        <Icon name="Check" size={Math.round(size * 0.7)} color={paletteOf(theme).statusDoneMark} />
      </View>
    );
  }
  return (
    <View {...a11y}>
      <Icon name={look.icon} size={size} color={look.color} />
    </View>
  );
}
