import type { PluginTheme } from "@getpaseo/plugin";
import { Icon } from "@getpaseo/plugin/client/ui";
import { View } from "react-native";
import { iconSize } from "./tokens";
import { paletteOf } from "./palette";

const BAR_HEIGHTS = [5, 8, 11];
const FILLED_BARS: Record<string, number> = { high: 3, medium: 2, low: 1 };

// Signal bars for high/medium/low, an alert mark for urgent, nothing for no priority.
export function PriorityIcon({ theme, priority }: { theme: PluginTheme; priority: string }) {
  const colors = paletteOf(theme);
  if (priority === "urgent") return <Icon name="CircleAlert" size={iconSize.sm} color={colors.priority.urgent} />;
  const filled = FILLED_BARS[priority];
  if (!filled) return null;
  const color = colors.priority[priority as "high" | "medium" | "low"];
  return (
    <View accessibilityLabel={`${priority} priority`} style={{ flexDirection: "row", alignItems: "flex-end", gap: 1.5, height: 11 }}>
      {BAR_HEIGHTS.map((height, index) => (
        <View key={height} style={{ width: 3, height, borderRadius: 1, backgroundColor: index < filled ? color : (colors.priorityBarEmpty ?? color), opacity: index < filled || colors.priorityBarEmpty ? 1 : colors.emptyBarOpacity }} />
      ))}
    </View>
  );
}
