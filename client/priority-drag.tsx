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

// A grip a tap adds to Priority. With `onTap` (a compact Inbox row, SWE-1677) it is the row's one
// Actions target instead: a tap opens the row's actions (Add to Priority among them), a drag still
// drops the ticket on Priority.
export function PriorityHandle({ theme, title, add, drop, onTap }: { theme: PluginTheme; title: string; add(): void; drop: PriorityDrop; onTap?(): void }) {
  const latest = useRef({ add, drop, onTap });
  latest.current = { add, drop, onTap };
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
      <Pressable accessibilityRole="button" accessibilityLabel={onTap ? `Actions for ${title}` : `Add ${title} to Priority`}
        accessibilityHint={onTap ? "Opens actions, including Add to Priority; drag to Priority" : "Drag to Priority or tap to add"} onPressIn={() => { suppressTap.current = false; }}
        onPress={() => {
          if (suppressTap.current) return;
          if (latest.current.onTap) latest.current.onTap();
          else latest.current.add();
        }}
        style={{ width: heights.tap, minHeight: heights.tap, alignItems: "center", justifyContent: "center" }}>
        <Icon name={onTap ? "Ellipsis" : "GripVertical"} size={iconSize.md} color={paletteOf(theme).textMuted} />
      </Pressable>
    </View>
  );
}
