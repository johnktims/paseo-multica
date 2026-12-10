// Plugin-drawn placeholders for slow loads: grey bars where text will land. As in Multica they wait
// 200 ms before showing (a quick load never flashes them), then pulse (client/motion-views.tsx).
import type { PluginTheme } from "@getpaseo/plugin";
import { View } from "react-native";
import { SkeletonPulse } from "./motion-views";
import { space } from "./tokens";
import { paletteOf } from "./palette";

function Bar({ theme, height, width, radius = 4 }: { theme: PluginTheme; height: number; width: number | `${number}%`; radius?: number }) {
  return <View style={{ height, width, borderRadius: radius, backgroundColor: paletteOf(theme).skeleton }} />;
}

// A ticket: a 26 px title bar and two 14 px lines.
export function TicketSkeleton({ theme }: { theme: PluginTheme }) {
  return (
    <View accessibilityLabel="Loading ticket">
      <SkeletonPulse style={{ gap: space[3], padding: space[4] }}>
        <Bar theme={theme} height={26} width="70%" />
        <Bar theme={theme} height={14} width="95%" />
        <Bar theme={theme} height={14} width="60%" />
      </SkeletonPulse>
    </View>
  );
}

// A list: four rows of a 36 px circle and two lines.
export function ListSkeleton({ theme, rows = 4 }: { theme: PluginTheme; rows?: number }) {
  return (
    <View accessibilityLabel="Loading">
    <SkeletonPulse style={{ paddingVertical: space[1] }}>
      {Array.from({ length: rows }, (_, index) => (
        <View key={index} style={{ flexDirection: "row", alignItems: "center", gap: space[3], paddingHorizontal: space[4], paddingVertical: space[2.5] }}>
          <Bar theme={theme} height={36} width={36} radius={18} />
          <View style={{ flex: 1, gap: space[2] }}>
            <Bar theme={theme} height={14} width="60%" />
            <Bar theme={theme} height={12} width="85%" />
          </View>
        </View>
      ))}
    </SkeletonPulse>
    </View>
  );
}
