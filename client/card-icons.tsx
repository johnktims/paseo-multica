import type { PluginTheme } from "@getpaseo/plugin";
import { Icon } from "@getpaseo/plugin/client/ui";
import { View } from "react-native";

// Lucide icon and theme colour per status category, as Multica distinguishes them:
// backlog dotted, todo empty, in progress half full (amber), in review green, done a filled check,
// blocked and cancelled a red slash.
export function statusLook(theme: PluginTheme, category: string): { icon: string; color: string } {
  const { colors } = theme;
  switch (category) {
    case "backlog":
      return { icon: "CircleDashed", color: colors.foregroundMuted };
    case "in_progress":
      return { icon: "Contrast", color: colors.statusWarning };
    case "in_review":
      return { icon: "CircleDot", color: colors.statusSuccess };
    case "done":
      return { icon: "CircleCheck", color: colors.accent };
    case "blocked":
    case "cancelled":
      return { icon: "CircleSlash", color: colors.statusDanger };
    default:
      return { icon: "Circle", color: colors.foregroundMuted };
  }
}

export function StatusIcon({ theme, category, size = 14 }: { theme: PluginTheme; category: string; size?: number }) {
  const look = statusLook(theme, category);
  if (category === "done") {
    return (
      <View style={{ width: size, height: size, borderRadius: size / 2, backgroundColor: look.color, alignItems: "center", justifyContent: "center" }}>
        <Icon name="Check" size={Math.round(size * 0.7)} color={theme.colors.accentForeground} />
      </View>
    );
  }
  return <Icon name={look.icon} size={size} color={look.color} />;
}

const BAR_HEIGHTS = [5, 8, 11];
const FILLED_BARS: Record<string, number> = { high: 3, medium: 2, low: 1 };

// Signal bars for high/medium/low, an alert mark for urgent, nothing for no priority.
export function PriorityIcon({ theme, priority }: { theme: PluginTheme; priority: string }) {
  const { colors } = theme;
  if (priority === "urgent") return <Icon name="CircleAlert" size={13} color={colors.statusDanger} />;
  const filled = FILLED_BARS[priority];
  if (!filled) return null;
  return (
    <View accessibilityLabel={`${priority} priority`} style={{ flexDirection: "row", alignItems: "flex-end", gap: 1.5, height: 11 }}>
      {BAR_HEIGHTS.map((height, index) => (
        <View key={height} style={{ width: 3, height, borderRadius: 1, backgroundColor: index < filled ? colors.foregroundMuted : colors.border }} />
      ))}
    </View>
  );
}
