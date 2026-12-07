import { useEffect, useRef, useState, type ReactNode } from "react";
import { AccessibilityInfo, Animated, Easing, Platform } from "react-native";

export const PULSE_LOW = 0.55;
export const PULSE_HALF_PERIOD_MS = 1000;
// Shown instead of the loop when the user asks the system to reduce motion.
export const PULSE_STATIC = 0.75;

function useReducedMotion(): boolean {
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

// Softly fades its children between full opacity and PULSE_LOW (about 2 s per loop) while `active`.
export function Pulse({ active, children }: { active: boolean; children: ReactNode }) {
  const opacity = useRef(new Animated.Value(1)).current;
  const reduced = useReducedMotion();
  const animate = active && !reduced;
  useEffect(() => {
    if (!animate) {
      opacity.setValue(1);
      return;
    }
    const step = (toValue: number) =>
      Animated.timing(opacity, {
        toValue,
        duration: PULSE_HALF_PERIOD_MS,
        easing: Easing.inOut(Easing.ease),
        useNativeDriver: Platform.OS !== "web",
      });
    const loop = Animated.loop(Animated.sequence([step(PULSE_LOW), step(1)]));
    loop.start();
    return () => {
      loop.stop();
      opacity.setValue(1);
    };
  }, [animate, opacity]);
  return <Animated.View style={{ opacity: active && reduced ? PULSE_STATIC : opacity }}>{children}</Animated.View>;
}
