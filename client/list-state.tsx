// The states every list shares, so they look and read the same everywhere: a friendly empty
// message, and an error with Retry. Loading is a skeleton (client/skeleton.tsx).
import type { PluginTheme } from "@getpaseo/plugin";
import { Icon } from "@getpaseo/plugin/client/ui";
import type { ReactNode } from "react";
import { Pressable, Text, View } from "react-native";
import { StaleContext, unreachableMessage } from "./host-down";
import { hostErrorMessage, isOfflineError } from "./host-error";
import { useOptionalShownHosts } from "./hosts";
import { buttonBox, buttonLabel, font, iconSize, radii, space, weight } from "./tokens";
import { useCompactKeys } from "./shortcut-runtime";
import { paletteOf } from "./palette";

export function ListEmpty({ theme, title, hint, action, heading }: { theme: PluginTheme; title: string; hint?: string; heading?: Pick<React.ComponentPropsWithRef<typeof View>, "ref" | "onFocus" | "onBlur">; action?: { label: string; onPress(): void } }) {
  const compact = useCompactKeys();
  const colors = paletteOf(theme);
  const titleText = <Text style={{ color: colors.text, ...font.body, fontWeight: weight.semibold, textAlign: "center" }}>{title}</Text>;
  return (
    <View accessibilityLabel={hint ? `${title} ${hint}` : title} style={{ alignItems: "center", gap: space[1.5], paddingVertical: space[8], paddingHorizontal: space[6] }}>
      {heading ? (
        <View {...heading} accessible accessibilityRole="header" accessibilityLabel={title} tabIndex={-1}>
          {titleText}
        </View>
      ) : titleText}
      {hint ? <Text style={{ color: colors.textMuted, ...font.label, textAlign: "center", maxWidth: 460 }}>{hint}</Text> : null}
      {action ? (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={action.label}
          onPress={action.onPress}
          style={{ marginTop: space[2.5], ...buttonBox(compact), backgroundColor: colors.primary }}
        >
          <Text style={{ ...buttonLabel, color: colors.primaryText }}>{action.label}</Text>
        </Pressable>
      ) : null}
    </View>
  );
}

// `where` names the host (or connection) that failed when several are on show.
// `host` is the host's label, used to word an unreachable host ("Can't reach <host>...").
export function ListError({ theme, message: raw, where: rawWhere, host, onRetry }: { theme: PluginTheme; message: string; where?: string | null; host?: string | null; onRetry?(): void }) {
  const colors = paletteOf(theme);
  const offline = isOfflineError(raw);
  const message = hostErrorMessage(raw, host ?? rawWhere);
  const where = offline ? null : rawWhere;
  return (
    <View
      accessibilityLabel={`${where ? `${where}: ` : ""}${message}`}
      style={{ flexDirection: "row", alignItems: "center", gap: space[2], marginHorizontal: space[3], marginVertical: space[2], paddingHorizontal: space[3], paddingVertical: space[2], borderRadius: radii.lg, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.surface }}
    >
      <Icon name="CircleAlert" size={iconSize.sm} color={colors.danger} />
      <Text style={{ flex: 1, color: colors.text, ...font.label }}>
        {where ? <Text style={{ fontWeight: weight.semibold }}>{`${where}: `}</Text> : null}
        {message}
      </Text>
      {onRetry ? (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={rawWhere ? `Retry ${rawWhere}` : "Retry"}
          onPress={onRetry}
          hitSlop={10}
          style={({ pressed }) => ({ paddingHorizontal: space[2.5], paddingVertical: space[1], borderRadius: radii.md, borderWidth: 1, borderColor: colors.border, backgroundColor: pressed ? colors.pressed : colors.page })}
        >
          <Text style={{ color: colors.text, ...font.label }}>Retry</Text>
        </Pressable>
      ) : null}
    </View>
  );
}

// One line at the top of a merged list while some of its hosts can't be reached (client/host-down.ts):
// "Can't reach Build box. Showing what it last sent." `hostIds` narrows it to the hosts the list
// shows (default: every shown host). Nothing when all are reachable.
export function HostDownBanner({ theme, hostIds, onRetry }: { theme: PluginTheme; hostIds?: readonly string[]; onRetry?(): void }) {
  const hosts = useOptionalShownHosts();
  const down = (hosts?.down ?? []).filter((id) => !hostIds || hostIds.includes(id));
  if (!hosts || down.length === 0) return null;
  const message = unreachableMessage(down.map((id) => ({ label: hosts.label(id), seen: hosts.seen(id) })));
  const colors = paletteOf(theme);
  return (
    <View
      accessibilityLabel={message}
      accessibilityRole="alert"
      style={{ flexDirection: "row", alignItems: "center", gap: space[2], marginHorizontal: space[3], marginVertical: space[1.5], paddingHorizontal: space[3], paddingVertical: space[1.5], borderRadius: radii.lg, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.surface }}
    >
      <Icon name="CloudOff" size={iconSize.sm} color={colors.warning} />
      <Text numberOfLines={2} style={{ flex: 1, color: colors.text, ...font.label }}>{message}</Text>
      {onRetry ? (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Retry unreachable hosts"
          onPress={onRetry}
          hitSlop={10}
          style={({ pressed }) => ({ paddingHorizontal: space[2.5], paddingVertical: space[1], borderRadius: radii.md, borderWidth: 1, borderColor: colors.border, backgroundColor: pressed ? colors.pressed : colors.page })}
        >
          <Text style={{ color: colors.text, ...font.label }}>Retry</Text>
        </Pressable>
      ) : null}
    </View>
  );
}

// Wraps a row from a host that can't be reached: dimmed, and its live badges hidden.
export function StaleRow({ stale, fill, children }: { stale: boolean; fill?: boolean; children: ReactNode }) {
  if (!stale) return <>{children}</>;
  return (
    <StaleContext.Provider value={true}>
      <View style={{ opacity: 0.5, ...(fill ? { flex: 1 } : null) }}>{children}</View>
    </StaleContext.Provider>
  );
}
