// A 44 × 44 pressable around a smaller visible control. hitSlop does not grow the box a browser
// hit-tests, so on the web the Pressable itself is 44 × 44, pulled back by a negative margin so the
// layout and the drawn control (`size` square, styled by `face`) stay as they were.
import type { ReactNode } from "react";
import { Pressable, View, type AccessibilityState, type ViewStyle } from "react-native";

export const TAP_SIZE = 44;

export function TapTarget({
  size,
  label,
  onPress,
  disabled,
  state,
  face,
  style,
  children,
}: {
  size: number;
  label: string;
  onPress(): void;
  disabled?: boolean;
  state?: AccessibilityState;
  face?(pressed: boolean): ViewStyle;
  style?: ViewStyle;
  children: ReactNode;
}) {
  const pull = -(TAP_SIZE - size) / 2;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={state}
      disabled={disabled}
      onPress={onPress}
      style={{ width: TAP_SIZE, height: TAP_SIZE, margin: pull, alignItems: "center", justifyContent: "center", ...style }}
    >
      {({ pressed }) => <View style={{ width: size, height: size, alignItems: "center", justifyContent: "center", ...face?.(pressed) }}>{children}</View>}
    </Pressable>
  );
}
