// Small shared pieces for the PR screens.
import type { PluginTheme } from "@getpaseo/plugin";
import { useKey, useRpc, type QueryKey } from "./source";
import { useToast } from "@getpaseo/plugin/client/ui";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useEffect, useRef, type ReactNode, type RefObject } from "react";
import { KeyHint } from "./shortcut-runtime";
import { Platform, Pressable, StyleSheet, Text, View, type StyleProp, type ViewStyle } from "react-native";
import { prOpRunRpc, type PrOp } from "../shared/contracts";
import { font, heights, radii, space, weight } from "./tokens";
import { paletteOf } from "./palette";

// What a dialog focuses when it opens (issue #152): a control the keyboard can act on at once. The
// host focuses the dialog's Close button, so it is moved a moment later.
export type FocusRef<T = View> = RefObject<T | null>;
export function useFocusWhen<T = View>(active: boolean): FocusRef<T> {
  const ref = useRef<T | null>(null);
  useEffect(() => {
    if (!active) return;
    const timer = setTimeout(() => (ref.current as { focus?: () => void } | null)?.focus?.(), 120);
    return () => clearTimeout(timer);
  }, [active]);
  return ref;
}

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
    <View style={{ paddingHorizontal: space[2], paddingVertical: space[0.5], borderRadius: radii.full, borderWidth: 1, borderColor: color, backgroundColor: filled ? color : "transparent" }}>
      <Text style={{ color: filled ? paletteOf(theme).onBrand : color, ...font.caption, fontWeight: weight.semibold }}>{label}</Text>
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
  // Phone: at least 44pt tall, the smallest comfortable tap target.
  tall?: boolean;
  icon?: ReactNode;
  style?: StyleProp<ViewStyle>;
  // An action from client/shortcuts.ts whose keys show after the label (wide layouts with a keyboard).
  shortcut?: string;
}

export function Button({ theme, label, onPress, accessibilityLabel, tone = "plain", disabled, small, tall, icon, style, shortcut }: ButtonProps) {
  const colors = paletteOf(theme);
  const fill = tone === "primary" ? colors.primary : tone === "danger" ? colors.danger : null;
  const text = disabled ? colors.textMuted : fill ? colors.primaryText : tone === "warning" ? colors.warningText : colors.text;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel ?? label}
      accessibilityState={{ disabled: Boolean(disabled) }}
      disabled={disabled}
      onPress={onPress}
      // At least a 44pt target either way: a small button is 24pt tall, a normal one 28pt (Multica's).
      hitSlop={small ? 10 : 8}
      style={({ pressed }) => [
        {
          flexDirection: "row",
          alignItems: "center",
          justifyContent: "center",
          gap: space[1.5],
          minHeight: tall ? heights.tap : small ? heights.chip : heights.button,
          paddingHorizontal: small ? space[2] : space[2.5],
          paddingVertical: space[0.5],
          borderRadius: radii.md,
          borderWidth: 1,
          borderColor: fill && !disabled ? fill : colors.border,
          backgroundColor: disabled ? colors.surface : fill ?? (pressed ? colors.pressed : colors.surface),
          opacity: pressed ? 0.85 : 1,
        },
        style,
      ]}
    >
      {icon}
      {label ? <Text style={{ color: text, ...(small ? font.caption : font.label), fontWeight: weight.medium }}>{label}</Text> : null}
      {shortcut ? <KeyHint action={shortcut} theme={theme} /> : null}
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


// The buttons at the foot of every confirmation: the way out first, then the action, right-aligned.
// A destructive action is filled with the theme's danger colour, anything else with the accent.
export function ConfirmButtons({ theme, compact, cancel, confirm }: {
  theme: PluginTheme;
  compact?: boolean;
  cancel: { label: string; accessibilityLabel?: string; onPress(): void; disabled?: boolean };
  confirm: { label: string; accessibilityLabel?: string; onPress(): void; destructive?: boolean; disabled?: boolean; icon?: ReactNode };
}) {
  return (
    <View style={{ flexDirection: "row", justifyContent: "flex-end", flexWrap: "wrap", gap: space[2] }}>
      <Button theme={theme} tall={compact} label={cancel.label} accessibilityLabel={cancel.accessibilityLabel} disabled={cancel.disabled} onPress={cancel.onPress} />
      <Button
        theme={theme}
        tall={compact}
        tone={confirm.destructive ? "danger" : "primary"}
        label={confirm.label}
        accessibilityLabel={confirm.accessibilityLabel}
        disabled={confirm.disabled}
        icon={confirm.icon}
        onPress={confirm.onPress}
      />
    </View>
  );
}
