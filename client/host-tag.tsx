import type { PluginTheme } from "@getpaseo/plugin";
import { Text, View } from "react-native";

// Which host a row of a merged list comes from.
export function HostTag({ theme, label }: { theme: PluginTheme; label: string }) {
  const { colors } = theme;
  return (
    <View
      accessibilityLabel={`On ${label}`}
      style={{ paddingHorizontal: 6, paddingVertical: 1, borderRadius: 4, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.surface1, maxWidth: 110 }}
    >
      <Text numberOfLines={1} style={{ color: colors.foregroundMuted, fontSize: 11 }}>
        {label}
      </Text>
    </View>
  );
}
