// Small shared pieces for the PR screens.
import type { PluginTheme } from "@getpaseo/plugin";
import { useKey, useRpc, type QueryKey } from "./source";
import { useToast } from "@getpaseo/plugin/client/ui";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import type { ReactNode } from "react";
import { Platform, Pressable, StyleSheet, Text, View, type StyleProp, type ViewStyle } from "react-native";
import { prOpRunRpc, type PrOp } from "../shared/contracts";

// Named fonts before the generic: on some Linux setups the generic "monospace" resolves to a font
// with no Latin glyphs, and the text disappears.
export const MONO = Platform.select({ ios: "Menlo", android: "monospace", default: 'ui-monospace, SFMono-Regular, Menlo, Consolas, "Liberation Mono", "DejaVu Sans Mono", monospace' });

export function prPageKey(qk: (...parts: unknown[]) => QueryKey, repo: string, number: number): QueryKey {
  return qk("pr-page", repo, number);
}

// A translucent wash of a theme colour behind a row (theme colours come in any CSS format, so no
// string maths on them).
export function Tint({ color, opacity = 0.14 }: { color: string; opacity?: number }) {
  return <View pointerEvents="none" style={[StyleSheet.absoluteFill, { backgroundColor: color, opacity }]} />;
}

export function Pill({ theme, label, color, filled }: { theme: PluginTheme; label: string; color: string; filled?: boolean }) {
  return (
    <View style={{ paddingHorizontal: 8, paddingVertical: 2, borderRadius: 999, borderWidth: 1, borderColor: color, backgroundColor: filled ? color : "transparent" }}>
      <Text style={{ color: filled ? theme.colors.accentForeground : color, fontSize: 12, fontWeight: "600" }}>{label}</Text>
    </View>
  );
}

interface ButtonProps {
  theme: PluginTheme;
  label: string;
  onPress(): void;
  accessibilityLabel?: string;
  tone?: "primary" | "plain" | "danger" | "warning";
  disabled?: boolean;
  small?: boolean;
  icon?: ReactNode;
  style?: StyleProp<ViewStyle>;
}

export function Button({ theme, label, onPress, accessibilityLabel, tone = "plain", disabled, small, icon, style }: ButtonProps) {
  const { colors } = theme;
  const fill = tone === "primary" ? colors.accent : tone === "danger" ? colors.statusDanger : null;
  const text = disabled ? colors.foregroundMuted : fill ? colors.accentForeground : tone === "warning" ? colors.statusWarning : colors.foreground;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel ?? label}
      accessibilityState={{ disabled: Boolean(disabled) }}
      disabled={disabled}
      onPress={onPress}
      hitSlop={4}
      style={({ pressed }) => [
        {
          flexDirection: "row",
          alignItems: "center",
          gap: 6,
          paddingHorizontal: small ? 8 : 12,
          paddingVertical: small ? 4 : 7,
          borderRadius: 6,
          borderWidth: 1,
          borderColor: fill && !disabled ? fill : colors.border,
          backgroundColor: disabled ? colors.surface1 : fill ?? (pressed ? colors.surface2 : colors.surface1),
          opacity: pressed ? 0.85 : 1,
        },
        style,
      ]}
    >
      {icon}
      {label ? <Text style={{ color: text, fontSize: small ? 12 : 14, fontWeight: tone === "primary" ? "600" : "400" }}>{label}</Text> : null}
    </Pressable>
  );
}

// Runs an operation that needs no confirmation (comments, replies, resolving), with a toast and a refetch.
export function usePrOp(repo: string, number: number) {
  const qk = useKey();
  const run = useRpc(prOpRunRpc);
  const queryClient = useQueryClient();
  const toast = useToast();
  return useMutation({
    mutationFn: (op: PrOp) => run({ repo, number, op }),
    onSuccess: () => void queryClient.invalidateQueries({ queryKey: prPageKey(qk, repo, number) }),
    onError: (failure: Error) => toast.error(failure.message),
  });
}

export function relative(at: string, now = Date.now()): string {
  const minutes = Math.round((now - Date.parse(at)) / 60_000);
  if (!Number.isFinite(minutes)) return "";
  if (minutes < 1) return "just now";
  if (minutes < 60) return `${minutes}m`;
  if (minutes < 60 * 24) return `${Math.round(minutes / 60)}h`;
  return `${Math.round(minutes / 60 / 24)}d`;
}
