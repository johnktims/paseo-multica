// Plugin-drawn placeholders for slow loads: grey bars where text will land. No animation.
import type { PluginTheme } from "@getpaseo/plugin";
import { View } from "react-native";

function Bar({ theme, height, width, radius = 4 }: { theme: PluginTheme; height: number; width: number | `${number}%`; radius?: number }) {
  return <View style={{ height, width, borderRadius: radius, backgroundColor: theme.colors.border }} />;
}

// A ticket: a 26 px title bar and two 14 px lines.
export function TicketSkeleton({ theme }: { theme: PluginTheme }) {
  return (
    <View accessibilityLabel="Loading ticket" style={{ gap: 12, padding: 16 }}>
      <Bar theme={theme} height={26} width="70%" />
      <Bar theme={theme} height={14} width="95%" />
      <Bar theme={theme} height={14} width="60%" />
    </View>
  );
}

// A list: four rows of a 36 px circle and two lines.
export function ListSkeleton({ theme, rows = 4 }: { theme: PluginTheme; rows?: number }) {
  return (
    <View accessibilityLabel="Loading" style={{ paddingVertical: 4 }}>
      {Array.from({ length: rows }, (_, index) => (
        <View key={index} style={{ flexDirection: "row", alignItems: "center", gap: 12, paddingHorizontal: 16, paddingVertical: 10 }}>
          <Bar theme={theme} height={36} width={36} radius={18} />
          <View style={{ flex: 1, gap: 8 }}>
            <Bar theme={theme} height={14} width="60%" />
            <Bar theme={theme} height={12} width="85%" />
          </View>
        </View>
      ))}
    </View>
  );
}
