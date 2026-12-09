// The states every list shares, so they look and read the same everywhere: a friendly empty
// message, and an error with Retry. Loading is a skeleton (client/skeleton.tsx).
import type { PluginTheme } from "@getpaseo/plugin";
import { Icon } from "@getpaseo/plugin/client/ui";
import { Pressable, Text, View } from "react-native";
import { hostErrorMessage, isOfflineError } from "./host-error";

export function ListEmpty({ theme, title, hint }: { theme: PluginTheme; title: string; hint?: string }) {
  const { colors } = theme;
  return (
    <View accessibilityLabel={hint ? `${title} ${hint}` : title} style={{ alignItems: "center", gap: 6, paddingVertical: 48, paddingHorizontal: 24 }}>
      <Text style={{ color: colors.foreground, fontSize: 15, fontWeight: "600", textAlign: "center" }}>{title}</Text>
      {hint ? <Text style={{ color: colors.foregroundMuted, fontSize: 13, textAlign: "center" }}>{hint}</Text> : null}
    </View>
  );
}

// `where` names the host (or connection) that failed when several are on show.
// `host` is the host's label, used to word an unreachable host ("Can't reach <host>...").
export function ListError({ theme, message: raw, where: rawWhere, host, onRetry }: { theme: PluginTheme; message: string; where?: string | null; host?: string | null; onRetry?(): void }) {
  const { colors } = theme;
  const offline = isOfflineError(raw);
  const message = hostErrorMessage(raw, host ?? rawWhere);
  const where = offline ? null : rawWhere;
  return (
    <View
      accessibilityLabel={`${where ? `${where}: ` : ""}${message}`}
      style={{ flexDirection: "row", alignItems: "center", gap: 8, marginHorizontal: 12, marginVertical: 8, paddingHorizontal: 12, paddingVertical: 8, borderRadius: 8, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.surface1 }}
    >
      <Icon name="CircleAlert" size={14} color={colors.statusDanger} />
      <Text style={{ flex: 1, color: colors.foreground, fontSize: 13 }}>
        {where ? <Text style={{ fontWeight: "600" }}>{`${where}: `}</Text> : null}
        {message}
      </Text>
      {onRetry ? (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={rawWhere ? `Retry ${rawWhere}` : "Retry"}
          onPress={onRetry}
          hitSlop={10}
          style={({ pressed }) => ({ paddingHorizontal: 10, paddingVertical: 4, borderRadius: 6, borderWidth: 1, borderColor: colors.border, backgroundColor: pressed ? colors.surface2 : colors.surface0 })}
        >
          <Text style={{ color: colors.foreground, fontSize: 13 }}>Retry</Text>
        </Pressable>
      ) : null}
    </View>
  );
}
