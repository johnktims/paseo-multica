import type { PluginTheme } from "@getpaseo/plugin";
import { useEffect, useRef, useState } from "react";
import { AccessibilityInfo, Animated, Easing, Platform, Text, View } from "react-native";
import type { Activity } from "./activity";
import { Avatar } from "./avatar";
import { useStale } from "./host-down";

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
      style={{ width: 6, height: 6, borderRadius: 3, backgroundColor: theme.colors.accent, opacity }}
    />
  );
}

// Agent avatar plus "Working" (with a pulsing dot) or a muted, static "Queued". Renders nothing when idle.
export function ActivityBadge({ theme, activity, showName = false, compact = false }: { theme: PluginTheme; activity: Activity | null | undefined; showName?: boolean; compact?: boolean }) {
  const { colors } = theme;
  // A row from a host that can't be reached: its activity is no longer known to be true.
  const stale = useStale();
  if (!activity || stale) return null;
  const running = activity.state === "running";
  const who = activity.agentName ? `${activity.agentName} ` : "";
  return (
    <View
      accessible
      accessibilityLabel={running ? `${who}working` : `${who}queued`}
      style={{ flexDirection: "row", alignItems: "center", gap: 4, flexShrink: 0 }}
    >
      {activity.agentName && compact && running ? (
        <View testID="activity-ring" style={{ padding: 1, borderRadius: 999, borderWidth: 1, borderColor: colors.accent }}>
          <Avatar theme={theme} name={activity.agentName} emoji={activity.agentEmoji} size={14} />
        </View>
      ) : (
        activity.agentName && <Avatar theme={theme} name={activity.agentName} emoji={activity.agentEmoji} size={16} dim={!running} />
      )}
      {showName && activity.agentName && (
        <Text numberOfLines={1} style={{ color: running ? colors.foreground : colors.foregroundMuted, fontSize: 12, maxWidth: 120 }}>
          {activity.agentName}
        </Text>
      )}
      {running && !compact && <PulsingDot theme={theme} />}
      {!compact && <Text style={{ color: running ? colors.accent : colors.foregroundMuted, fontSize: 12, fontWeight: running ? "600" : "400" }}>
        {running ? "Working" : "Queued"}
      </Text>}
    </View>
  );
}
