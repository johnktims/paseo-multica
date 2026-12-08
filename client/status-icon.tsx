import type { PluginTheme } from "@getpaseo/plugin";
import { Text, View } from "react-native";

// A small round status mark, drawn from the status category.
export function StatusIcon({ theme, category, label, size = 14 }: { theme: PluginTheme; category: string; label: string; size?: number }) {
  const { colors } = theme;
  const tone: Record<string, string> = {
    in_progress: colors.statusWarning,
    in_review: colors.statusSuccess,
    blocked: colors.statusDanger,
    done: colors.accent,
  };
  const color = tone[category] ?? colors.foregroundMuted;
  const filled = category === "done";
  const half = category === "in_progress" || category === "in_review";
  return (
    <View
      accessibilityLabel={`Status: ${label}`}
      style={{
        width: size,
        height: size,
        borderRadius: size / 2,
        borderWidth: 1.5,
        borderColor: color,
        borderStyle: category === "backlog" ? "dashed" : "solid",
        backgroundColor: filled ? color : "transparent",
        alignItems: "center",
        justifyContent: "center",
      }}
    >
      {half && <View style={{ width: size / 2 - 1, height: size / 2 - 1, borderRadius: size / 4, backgroundColor: color }} />}
      {category === "cancelled" && <Text style={{ color, fontSize: size - 5, lineHeight: size - 3, fontWeight: "700" }}>×</Text>}
      {category === "done" && <Text style={{ color: colors.accentForeground, fontSize: size - 6, lineHeight: size - 4, fontWeight: "700" }}>✓</Text>}
    </View>
  );
}
