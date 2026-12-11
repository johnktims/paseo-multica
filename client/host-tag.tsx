import type { PluginTheme } from "@getpaseo/plugin";
import { Text, View } from "react-native";
import { useOptionalShownHosts } from "./hosts";
import { font, radii, space } from "./tokens";
import { paletteOf } from "./palette";

// A small rounded square in the host's colour. Squares, so it is not mistaken for a status dot.
// Hollow when the host is turned off.
export function HostPip({ color, size = 7, hollow }: { color: string; size?: number; hollow?: boolean }) {
  return <View style={{ width: size, height: size, borderRadius: radii.xs, borderWidth: hollow ? 1 : 0, borderColor: color, backgroundColor: hollow ? "transparent" : color }} />;
}

// Which host a row of a merged list comes from: outlined and marked in the host's colour, with the
// label in the usual muted text so it stays readable in every theme.
export function HostTag({ theme, label, hostId, maxWidth = 120 }: { theme: PluginTheme; label: string; hostId?: string; maxWidth?: number }) {
  const colors = paletteOf(theme);
  const hosts = useOptionalShownHosts();
  const tint = hostId && hosts ? hosts.tint(hostId, theme) : null;
  return (
    <View
      accessibilityLabel={`On ${label}`}
      style={{ flexDirection: "row", alignItems: "center", gap: space[1], paddingHorizontal: space[1.5], paddingVertical: 1, borderRadius: radii.sm, borderWidth: 1, borderColor: tint ?? colors.border, backgroundColor: colors.surface, maxWidth }}
    >
      {tint ? <HostPip color={tint} size={6} /> : null}
      <Text numberOfLines={1} style={{ flexShrink: 1, color: colors.textMuted, ...font.micro }}>
        {label}
      </Text>
    </View>
  );
}
