import type { PluginTheme } from "@getpaseo/plugin";
import { Icon } from "@getpaseo/plugin/client/ui";
import { useMemo, useRef } from "react";
import { PanResponder, Platform, Pressable, View, type ViewStyle } from "react-native";
import { paletteOf } from "./palette";
import { heights, iconSize } from "./tokens";

export interface PriorityDrop {
  start(): void;
  end(x: number, y: number, add: () => void): void;
  cancel(): void;
}

export function PriorityHandle({ theme, title, add, drop }: { theme: PluginTheme; title: string; add(): void; drop: PriorityDrop }) {
  const latest = useRef({ add, drop });
  latest.current = { add, drop };
  const suppressTap = useRef(false);
  const pan = useMemo(() => PanResponder.create({
    onMoveShouldSetPanResponderCapture: (_, gesture) => Math.abs(gesture.dx) > 8 || Math.abs(gesture.dy) > 8,
    onPanResponderGrant: () => {
      suppressTap.current = true;
      latest.current.drop.start();
    },
    onPanResponderRelease: (_, gesture) => {
      latest.current.drop.end(gesture.moveX, gesture.moveY, latest.current.add);
    },
    // A drag to Priority keeps the touch: the sidebar's panel swipe never takes it over.
    onPanResponderTerminationRequest: () => false,
    onPanResponderTerminate: () => latest.current.drop.cancel(),
  }), []);
  return (
    <View {...pan.panHandlers} style={Platform.OS === "web" ? ({ touchAction: "none" } as ViewStyle) : undefined}>
      <Pressable accessibilityRole="button" accessibilityLabel={`Add ${title} to Priority`} accessibilityHint="Drag to Priority or tap to add" onPressIn={() => { suppressTap.current = false; }}
        onPress={() => { if (!suppressTap.current) latest.current.add(); }}
        style={{ width: heights.tap, minHeight: heights.tap, alignItems: "center", justifyContent: "center" }}>
        <Icon name="GripVertical" size={iconSize.md} color={paletteOf(theme).textMuted} />
      </Pressable>
    </View>
  );
}
