import type { PluginTheme } from "@getpaseo/plugin";
import { useEffect, useRef, useState } from "react";
import { AccessibilityInfo, Animated, Easing, Platform, Text, View } from "react-native";
import { activityText, type Activity } from "./activity";
import { Avatar } from "./avatar";
import { useStale } from "./host-down";
import { font, radii, space, weight } from "./tokens";
import { paletteOf } from "./palette";

// Multica's mobile app pulses a dot beside "Working": opacity 0.3 to 1.0 and back over 2 s.
export const DOT_LOW = 0.3;
export const DOT_HALF_PERIOD_MS = 1000;

export function useReducedMotion(): boolean {
  const [reduced, setReduced] = useState(false);
  useEffect(() => {
    let alive = true;
    void AccessibilityInfo.isReduceMotionEnabled?.()
      .then((value) => alive && setReduced(value))
      .catch(() => {});
    const subscription = AccessibilityInfo.addEventListener?.("reduceMotionChanged", setReduced);
    return () => {
      alive = false;
      subscription?.remove?.();
    };
  }, []);
  return reduced;
}

function PulsingDot({ theme }: { theme: PluginTheme }) {
  const opacity = useRef(new Animated.Value(1)).current;
  const reduced = useReducedMotion();
  useEffect(() => {
    if (reduced) {
      opacity.setValue(1);
      return;
    }
    const step = (toValue: number) =>
      Animated.timing(opacity, {
        toValue,
        duration: DOT_HALF_PERIOD_MS,
        easing: Easing.inOut(Easing.ease),
        useNativeDriver: Platform.OS !== "web",
      });
    const loop = Animated.loop(Animated.sequence([step(DOT_LOW), step(1)]));
    loop.start();
    return () => {
      loop.stop();
      opacity.setValue(1);
    };
  }, [reduced, opacity]);
  return (
    <Animated.View
      testID="activity-dot"
      style={{ width: 6, height: 6, borderRadius: radii.xs, backgroundColor: paletteOf(theme).working, opacity }}
    />
  );
}

// How each state is drawn: its colour, and whether the dot pulses (only while working).
function stateStyle(theme: PluginTheme, state: Activity["state"]): { color: string; strong: boolean; ring: string | null } {
  const colors = paletteOf(theme);
  switch (state) {
    case "running":
      return { color: colors.working, strong: true, ring: colors.working };
    case "waiting":
      return { color: colors.warning, strong: true, ring: colors.warning };
    case "queued":
      return { color: colors.textMuted, strong: false, ring: null };
    default:
      return { color: colors.textMuted, strong: false, ring: null };
  }
}

// Agent avatar plus "Working" (with a pulsing dot), "Waiting on you" (warning colour, still) or a
// muted, static "Queued". Renders nothing when idle, or when the row's host can't be reached.
export function ActivityBadge({ theme, activity, showName = false, compact = false }: { theme: PluginTheme; activity: Activity | null | undefined; showName?: boolean; compact?: boolean }) {
  const colors = paletteOf(theme);
  // A row from a host that can't be reached: its activity is no longer known to be true.
  const stale = useStale();
  if (!activity || stale) return null;
  const running = activity.state === "running";
  const look = stateStyle(theme, activity.state);
  const text = activityText(activity.state);
  const who = activity.agentName ? `${activity.agentName} ` : "";
  // The compact form (inbox rows, phone) is the avatar alone, except that waiting on you is spelled out.
  const showText = !compact || activity.state === "waiting";
  return (
    <View
      accessible
      accessibilityLabel={`${who}${text.toLowerCase()}`}
      style={{ flexDirection: "row", alignItems: "center", gap: space[1], flexShrink: 0 }}
    >
      {activity.agentName && compact && look.ring ? (
        <View testID="activity-ring" style={{ padding: 1, borderRadius: radii.full, borderWidth: 1, borderColor: look.ring }}>
          <Avatar theme={theme} name={activity.agentName} emoji={activity.agentEmoji} size={14} />
        </View>
      ) : (
        activity.agentName && <Avatar theme={theme} name={activity.agentName} emoji={activity.agentEmoji} size={16} dim={!look.strong} />
      )}
      {showName && activity.agentName && (
        <Text numberOfLines={1} style={{ color: look.strong ? colors.text : colors.textMuted, ...font.caption, maxWidth: 120 }}>
          {activity.agentName}
        </Text>
      )}
      {running && !compact && <PulsingDot theme={theme} />}
      {showText && <Text style={{ color: look.color, ...font.caption, fontWeight: look.strong ? weight.semibold : weight.regular }}>
        {text}
      </Text>}
    </View>
  );
}
