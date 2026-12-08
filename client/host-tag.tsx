import type { PluginTheme } from "@getpaseo/plugin";
import { Text, View } from "react-native";
import { useOptionalShownHosts } from "./hosts";

// A small rounded square in the host's colour. Squares, so it is not mistaken for a status dot.
// Hollow when the host is turned off.
export function HostPip({ color, size = 7, hollow }: { color: string; size?: number; hollow?: boolean }) {
  return <View style={{ width: size, height: size, borderRadius: 2, borderWidth: hollow ? 1 : 0, borderColor: color, backgroundColor: hollow ? "transparent" : color }} />;
}

// Which host a row of a merged list comes from: outlined and marked in the host's colour, with the
// label in the usual muted text so it stays readable in every theme.
export function HostTag({ theme, label, hostId }: { theme: PluginTheme; label: string; hostId?: string }) {
  const { colors } = theme;
  const hosts = useOptionalShownHosts();
  const tint = hostId && hosts ? hosts.tint(hostId, theme) : null;
  return (
    <View
      accessibilityLabel={`On ${label}`}
      style={{ flexDirection: "row", alignItems: "center", gap: 4, paddingHorizontal: 6, paddingVertical: 1, borderRadius: 4, borderWidth: 1, borderColor: tint ?? colors.border, backgroundColor: colors.surface1, maxWidth: 120 }}
    >
      {tint ? <HostPip color={tint} size={6} /> : null}
      <Text numberOfLines={1} style={{ flexShrink: 1, color: colors.foregroundMuted, fontSize: 11 }}>
        {label}
      </Text>
    </View>
  );
}
