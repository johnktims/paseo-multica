// The reusable motion pieces (issue #104), timed from client/motion.ts. React Native's Animated only:
// on a phone transforms and opacity run on the native driver; on the web (react-native-web) Animated
// runs in JavaScript, one requestAnimationFrame callback per running animation, so looping pieces share
// one clock per period (useLoop) and stop when nothing on screen uses them. LayoutAnimation is a no-op
// on the web, so heights animate here with Animated (Collapse), only on the row that changes.
//
// Reduced motion (the system setting, or prefers-reduced-motion on the web): nothing moves; things that
// would slide or fade just appear or go, loops stand still in their resting look.
import { type ReactNode, useEffect, useRef, useState } from "react";
import { AccessibilityInfo, Animated, Easing, Platform, Pressable, type PressableProps, type StyleProp, Text, type TextStyle, View, type ViewStyle } from "react-native";
import { paletteOf } from "./palette";
import type { PluginTheme } from "@getpaseo/plugin";
import { font } from "./tokens";
import { arrivals, beamGeometry, mergeLeaving, distance, duration, durationFor, type EasingName, easing, MAX_ARRIVING, period, shimmerBand, shakeOffsets, SKELETON_LOW, SPOKE_LOW, SPOKES } from "./motion";

// Opacity and transforms can run on the UI thread on a phone; react-native-web has no native driver.
export const nativeDriver = Platform.OS !== "web";

export function ease(name: EasingName): (value: number) => number {
  const [x1, y1, x2, y2] = easing[name];
  return Easing.bezier(x1, y1, x2, y2);
}

let reducedNow = false;
const reducedListeners = new Set<(value: boolean) => void>();
let reducedWatched = false;
function watchReduced() {
  if (reducedWatched) return;
  reducedWatched = true;
  const set = (value: boolean) => {
    reducedNow = Boolean(value);
    for (const listener of reducedListeners) listener(reducedNow);
  };
  void AccessibilityInfo.isReduceMotionEnabled?.()
    .then(set)
    .catch(() => {});
  AccessibilityInfo.addEventListener?.("reduceMotionChanged", set);
}

// Whether the user asked for less motion (AccessibilityInfo; on the web, prefers-reduced-motion).
export function useReducedMotion(): boolean {
  watchReduced();
  const [reduced, setReduced] = useState(reducedNow);
  useEffect(() => {
    reducedListeners.add(setReduced);
    setReduced(reducedNow);
    return () => void reducedListeners.delete(setReduced);
  }, []);
  return reduced;
}

// A timing animation with a named easing; instant when motion is reduced. `native` false for
// properties the native driver can't run (height, colours).
export function timing(value: Animated.Value, toValue: number, ms: number, name: EasingName, reduced: boolean, native = true): Animated.CompositeAnimation {
  return Animated.timing(value, { toValue, duration: durationFor(ms, reduced), easing: ease(name), useNativeDriver: native && nativeDriver });
}

// One clock per period shared by everything looping at that period (every "Working" shimmer on the
// board moves together, as one animation). Runs 0 → 1 linearly while at least one user is mounted.
interface Clock {
  value: Animated.Value;
  users: number;
  run: Animated.CompositeAnimation | null;
}
const clocks = new Map<number, Clock>();

export function useLoop(ms: number, enabled: boolean): Animated.Value {
  const [clock] = useState(() => {
    let found = clocks.get(ms);
    if (!found) {
      found = { value: new Animated.Value(0), users: 0, run: null };
      clocks.set(ms, found);
    }
    return found;
  });
  useEffect(() => {
    if (!enabled) return;
    clock.users += 1;
    if (!clock.run) {
      clock.value.setValue(0);
      clock.run = Animated.loop(Animated.timing(clock.value, { toValue: 1, duration: ms, easing: Easing.linear, useNativeDriver: nativeDriver }));
      clock.run.start();
    }
    return () => {
      clock.users -= 1;
      if (clock.users === 0) {
        clock.run?.stop();
        clock.run = null;
      }
    };
  }, [enabled, clock, ms]);
  return clock.value;
}

// How many shared clocks are running, for the motion test page and the screenshot script.
export function runningLoops(): number {
  return [...clocks.values()].filter((clock) => clock.run).length;
}

type Edge = "top" | "bottom" | "left" | "right";
function offsetFor(edge: Edge | null, value: Animated.Value, by: number) {
  if (!edge) return [];
  const sign = edge === "top" || edge === "left" ? -1 : 1;
  const moved = value.interpolate({ inputRange: [0, 1], outputRange: [sign * by, 0] });
  return edge === "top" || edge === "bottom" ? [{ translateY: moved }] : [{ translateX: moved }];
}

interface PresenceProps {
  show: boolean;
  children: ReactNode;
  // Slide in from this edge as it fades; none just fades.
  from?: Edge | null;
  by?: number;
  enterMs?: number;
  exitMs?: number;
  enterEasing?: EasingName;
  // Animate the first appearance too (default: a view shown from the start just shows).
  appear?: boolean;
  style?: StyleProp<ViewStyle>;
  pointerEvents?: "auto" | "none" | "box-none" | "box-only";
  testID?: string;
  onGone?(): void;
}

// Shows and hides its children with a fade (and a slide from an edge), keeping them drawn until the
// exit has finished.
export function Presence({ show, children, from = null, by = distance.arrive, enterMs = duration.fadeIn, exitMs = duration.fast, enterEasing = "emphasised", appear = false, style, pointerEvents, testID, onGone }: PresenceProps) {
  const reduced = useReducedMotion();
  const [mounted, setMounted] = useState(show);
  const value = useRef(new Animated.Value(show && !appear ? 1 : 0)).current;
  const gone = useRef(onGone);
  gone.current = onGone;
  useEffect(() => {
    if (show) setMounted(true);
    const run = show ? timing(value, 1, enterMs, enterEasing, reduced) : timing(value, 0, exitMs, "exit", reduced);
    run.start(({ finished }) => {
      if (finished && !show) {
        setMounted(false);
        gone.current?.();
      }
    });
    return () => run.stop();
  }, [show, reduced, value, enterMs, exitMs, enterEasing]);
  if (!mounted && !show) return null;
  return (
    <Animated.View testID={testID} pointerEvents={pointerEvents ?? (show ? "auto" : "none")} style={[style, { opacity: value, transform: reduced ? [] : offsetFor(from, value, by) }]}>
      {children}
    </Animated.View>
  );
}

export function Fade(props: Omit<PresenceProps, "from">) {
  return <Presence {...props} from={null} />;
}

export function SlideIn({ from, ...props }: Omit<PresenceProps, "from"> & { from: Edge }) {
  return <Presence enterMs={duration.slideIn} {...props} from={from} />;
}

// A row arriving in a list it wasn't in: fades in and rises a few px into place, once, on mount. Rows
// that were there already pass `animate` false and are drawn as they are.
export function Arrive({ animate, children, style }: { animate: boolean; children: ReactNode; style?: StyleProp<ViewStyle> }) {
  const reduced = useReducedMotion();
  const [first] = useState(animate);
  const value = useRef(new Animated.Value(first ? 0 : 1)).current;
  useEffect(() => {
    if (!first) return;
    const run = timing(value, 1, duration.slideIn, "emphasised", reduced);
    run.start();
    return () => run.stop();
  }, [first, reduced, value]);
  if (!first) return <View style={style}>{children}</View>;
  return <Animated.View style={[style, { opacity: value, transform: reduced ? [] : offsetFor("bottom", value, distance.arrive) }]}>{children}</Animated.View>;
}

const EMPTY: ReadonlySet<string> = new Set();

// Which of `keys` arrived after the list was first drawn (client/motion.ts `arrivals`). The memory
// lives as long as the list, so a refetch that brings back the same rows animates none of them.
// Pass `ready` false while the list is still loading: its first rows don't count as arrivals.
// Another `listId` (a tab, a filter) is another list: its first draw animates nothing either.
export function useArrivals(keys: readonly string[], ready = true, listId = ""): ReadonlySet<string> {
  const seen = useRef<Set<string> | null>(null);
  const seenFor = useRef(listId);
  if (seenFor.current !== listId) {
    seenFor.current = listId;
    seen.current = null;
  }
  if (!ready) return EMPTY;
  const first = seen.current === null;
  if (!seen.current) seen.current = new Set();
  const fresh = arrivals(seen.current, keys, first);
  return fresh.size > MAX_ARRIVING ? new Set() : fresh;
}

// Folds its children away (height and opacity together, 180 ms, or `ms`) when `open` turns false, and unfolds
// them when it turns true. Height can't use the native driver, so only the one row animates.
export function Collapse({ open, children, onClosed, style, testID, ms = duration.collapse }: { open: boolean; children: ReactNode; onClosed?(): void; style?: StyleProp<ViewStyle>; testID?: string; ms?: number }) {
  const reduced = useReducedMotion();
  const measured = useRef(0);
  const height = useRef(new Animated.Value(open ? 1 : 0)).current;
  const [state, setState] = useState<"open" | "moving" | "closed">(open ? "open" : "closed");
  const closed = useRef(onClosed);
  closed.current = onClosed;
  const firstRun = useRef(true);
  useEffect(() => {
    if (firstRun.current) {
      firstRun.current = false;
      return;
    }
    setState("moving");
    const run = timing(height, open ? 1 : 0, ms, "emphasised", reduced, false);
    run.start(({ finished }) => {
      if (!finished) return;
      setState(open ? "open" : "closed");
      if (!open) closed.current?.();
    });
    return () => run.stop();
  }, [open, reduced, height, ms]);
  if (state === "closed" && !open) return null;
  const moving = state === "moving";
  return (
    <Animated.View
      testID={testID}
      style={[style, moving ? { overflow: "hidden", opacity: height, height: height.interpolate({ inputRange: [0, 1], outputRange: [0, measured.current || 1] }) } : null]}
    >
      <View
        onLayout={(event) => {
          if (!moving) measured.current = event.nativeEvent.layout.height;
        }}
      >
        {children}
      </View>
    </Animated.View>
  );
}

// Breathes its children's opacity between 1 and `low` (Multica's "agent is replying" pulse; the
// mobile app's working dot). Still under reduced motion.
export function Pulse({ children, ms = period.pulse, low = 0.4, style, testID }: { children?: ReactNode; ms?: number; low?: number; style?: StyleProp<ViewStyle>; testID?: string }) {
  const reduced = useReducedMotion();
  const clock = useLoop(ms, !reduced);
  const opacity = reduced ? 1 : clock.interpolate({ inputRange: [0, 0.5, 1], outputRange: [1, low, 1], easing: ease("inOut") });
  return (
    <Animated.View testID={testID} style={[style, { opacity }]}>
      {children}
    </Animated.View>
  );
}

// A skeleton: nothing for the first 200 ms (a quick load never flashes one), then bars pulsing between
// full and half opacity every 2 s. Under reduced motion it shows still.
export function SkeletonPulse({ children, style, accessibilityLabel }: { children: ReactNode; style?: StyleProp<ViewStyle>; accessibilityLabel?: string }) {
  const reduced = useReducedMotion();
  const [shown, setShown] = useState(false);
  useEffect(() => {
    const timer = setTimeout(() => setShown(true), duration.skeletonHold);
    return () => clearTimeout(timer);
  }, []);
  const clock = useLoop(period.skeleton, shown && !reduced);
  const opacity = !shown ? 0 : reduced ? 1 : clock.interpolate({ inputRange: [0, 0.5, 1], outputRange: [1, SKELETON_LOW, 1], easing: ease("skeleton") });
  return (
    <Animated.View accessibilityLabel={accessibilityLabel} style={[style, { opacity }]}>
      {children}
    </Animated.View>
  );
}

// Text with a light passing over it (Multica's "Working", "Thinking", "Typing…"): the text in `color`,
// and a soft band of `highlight` crossing it every 2.5 s. One line only. Plain text under reduced motion.
export function Shimmer({ text, color, highlight, style, testID }: { text: string; color: string; highlight: string; style?: TextStyle; testID?: string }) {
  const reduced = useReducedMotion();
  const [width, setWidth] = useState(0);
  const clock = useLoop(period.shimmer, !reduced && width > 0);
  // The web runs Animated in JavaScript: one window there (a harder edge, a third of the work per frame).
  const band = shimmerBand(width, nativeDriver ? 3 : 1);
  return (
    <View testID={testID} style={{ overflow: "hidden", flexShrink: 1, minWidth: 0 }}>
      <Text numberOfLines={1} onLayout={(event) => setWidth(Math.round(event.nativeEvent.layout.width))} style={{ ...(style ?? font.body), color }}>
        {text}
      </Text>
      {!reduced && width > 0
        ? band.windows.map((window, index) => {
            const left = clock.interpolate({ inputRange: [0, 1], outputRange: [band.from - window.width / 2, band.to - window.width / 2] });
            const back = clock.interpolate({ inputRange: [0, 1], outputRange: [window.width / 2 - band.from, window.width / 2 - band.to] });
            return (
              <Animated.View key={index} pointerEvents="none" style={{ position: "absolute", top: 0, bottom: 0, left: 0, width: window.width, overflow: "hidden", opacity: window.opacity, transform: [{ translateX: left }] }}>
                <Animated.View style={{ position: "absolute", top: 0, left: 0, width, transform: [{ translateX: back }] }}>
                  <Text numberOfLines={1} style={{ ...(style ?? font.body), color: highlight }}>
                    {text}
                  </Text>
                </Animated.View>
              </Animated.View>
            );
          })
        : null}
    </View>
  );
}

// A turning ring with a gap (Multica's loader): 900 ms a turn. Under reduced motion it stands still.
export function Spinner({ size = 14, color, ms = period.spin, testID = "spinner" }: { size?: number; color: string; ms?: number; testID?: string }) {
  const reduced = useReducedMotion();
  const clock = useLoop(ms, !reduced);
  const rotate = clock.interpolate({ inputRange: [0, 1], outputRange: ["0deg", "360deg"] });
  const stroke = Math.max(1.5, Math.round(size / 8));
  return (
    <View testID={testID} accessibilityElementsHidden importantForAccessibility="no-hide-descendants" style={{ width: size, height: size, alignItems: "center", justifyContent: "center" }}>
      <Animated.View style={{ width: size - 2, height: size - 2, borderRadius: size, borderWidth: stroke, borderColor: color, borderTopColor: "transparent", transform: reduced ? [] : [{ rotate }] }} />
    </View>
  );
}

// Eight spokes fading in turn (the chat's "replying" mark): each fades from full to 16% over 800 ms,
// the next 100 ms behind. Under reduced motion they stand at full.
export function Spokes({ size = 14, color, testID = "spokes" }: { size?: number; color: string; testID?: string }) {
  const reduced = useReducedMotion();
  const clock = useLoop(period.spokes, !reduced);
  const length = size * 0.28;
  const thickness = Math.max(1.5, size / 9);
  return (
    <View testID={testID} accessibilityElementsHidden importantForAccessibility="no-hide-descendants" style={{ width: size, height: size }}>
      {Array.from({ length: SPOKES }, (_, index) => {
        const offset = index / SPOKES;
        const atStart = 1 - (1 - SPOKE_LOW) * (1 - offset);
        const opacity = reduced
          ? 1
          : offset === 0
            ? clock.interpolate({ inputRange: [0, 1], outputRange: [1, SPOKE_LOW] })
            : clock.interpolate({ inputRange: [0, offset - 0.0001, offset, 1], outputRange: [atStart, SPOKE_LOW, 1, atStart] });
        return (
          <View key={index} style={{ position: "absolute", left: 0, top: 0, width: size, height: size, alignItems: "center", transform: [{ rotate: `${index * (360 / SPOKES)}deg` }] }}>
            <Animated.View style={{ width: thickness, height: length, borderRadius: thickness, backgroundColor: color, opacity }} />
          </View>
        );
      })}
    </View>
  );
}

// A 1 px ring round its children with Multica's coloured light running round it every 3.2 s (the
// working chip in a ticket's header, the working agent's avatar). `fill` paints inside the ring, so the
// light shows only in the ring. Off, or under reduced motion, the ring is a still line in `rest`.
export function Beam({ theme, active, radius, fill, rest, children, style, testID = "beam" }: { theme: PluginTheme; active: boolean; radius: number; fill: string; rest: string; children: ReactNode; style?: StyleProp<ViewStyle>; testID?: string }) {
  const reduced = useReducedMotion();
  const [box, setBox] = useState<{ w: number; h: number } | null>(null);
  const running = active && !reduced && box !== null;
  const clock = useLoop(period.beam, running);
  const rotate = clock.interpolate({ inputRange: [0, 1], outputRange: ["0deg", "360deg"] });
  const beam = paletteOf(theme).beam;
  const geometry = box ? beamGeometry(box.w, box.h, beam.length) : null;
  return (
    <View
      testID={testID}
      onLayout={(event) => setBox({ w: Math.round(event.nativeEvent.layout.width), h: Math.round(event.nativeEvent.layout.height) })}
      style={[style, { borderRadius: radius, overflow: "hidden", padding: 1, backgroundColor: running ? "transparent" : rest }]}
    >
      {running && geometry ? (
        <Animated.View pointerEvents="none" style={{ position: "absolute", left: box.w / 2 - geometry.radius, top: box.h / 2 - geometry.radius, width: geometry.radius * 2, height: geometry.radius * 2, transform: [{ rotate }] }}>
          {geometry.angles.map((angle, index) => (
            <View key={index} style={{ position: "absolute", left: 0, top: 0, width: geometry.radius * 2, height: geometry.radius * 2, transform: [{ rotate: `${angle}deg` }] }}>
              <View
                style={{
                  position: "absolute",
                  top: 0,
                  left: geometry.radius - geometry.half,
                  width: 0,
                  height: 0,
                  borderTopWidth: geometry.radius,
                  borderLeftWidth: geometry.half,
                  borderRightWidth: geometry.half,
                  borderTopColor: beam[index % beam.length],
                  borderLeftColor: "transparent",
                  borderRightColor: "transparent",
                }}
              />
            </View>
          ))}
        </Animated.View>
      ) : null}
      <View style={{ borderRadius: Math.max(0, radius - 1), backgroundColor: fill }}>{children}</View>
    </View>
  );
}

// A Pressable that shrinks a little while held (96%, 100 ms in, 150 ms back). Multica's web rows and
// buttons change colour instead (webHover below); this is for the phone's floating chat button.
export function PressScale({ children, style, ...props }: Omit<PressableProps, "style" | "children"> & { children: ReactNode; style?: StyleProp<ViewStyle> }) {
  const reduced = useReducedMotion();
  const scale = useRef(new Animated.Value(1)).current;
  const to = (value: number, ms: number) => timing(scale, value, ms, "standard", reduced).start();
  return (
    <Pressable
      {...props}
      onPressIn={(event) => {
        to(0.96, duration.fast);
        props.onPressIn?.(event);
      }}
      onPressOut={(event) => {
        to(1, duration.base);
        props.onPressOut?.(event);
      }}
    >
      <Animated.View style={[style, { transform: [{ scale }] }]}>{children}</Animated.View>
    </Pressable>
  );
}

// Shakes its child sideways once each time `token` changes (not on mount): a refusal, as when the last
// host chip is tapped. Transform only, so it takes no room and runs on the native driver on a phone.
// A new token while it is moving restarts from rest, so offsets never add up. Nothing moves under
// reduced motion.
export function Shake({ token, children, style, testID }: { token: number; children: ReactNode; style?: StyleProp<ViewStyle>; testID?: string }) {
  const reduced = useReducedMotion();
  const offset = useRef(new Animated.Value(0)).current;
  const first = useRef(token);
  useEffect(() => {
    if (token === first.current) return;
    offset.stopAnimation();
    offset.setValue(0);
    if (reduced) return;
    const step = duration.shake / shakeOffsets.length;
    Animated.sequence(shakeOffsets.map((to) => Animated.timing(offset, { toValue: to, duration: step, easing: Easing.linear, useNativeDriver: nativeDriver }))).start();
  }, [token]);
  return (
    <Animated.View testID={testID} style={[style, { transform: [{ translateX: offset }] }]}>
      {children}
    </Animated.View>
  );
}

// Web only: ease colour changes (hover, pressed, selected) over 150 ms as Multica's rows and buttons do.
// react-native-web passes transition* styles to the element; a phone has no hover and React Native
// doesn't know these styles, so they're left out there, and under reduced motion. Spread into a style:
// `style={{ ...hover, backgroundColor }}` with `const hover = useWebHover()`.
const [h1, h2, h3, h4] = easing.standard;
const WEB_HOVER = { transitionProperty: "background-color, border-color, color, opacity", transitionDuration: `${duration.base}ms`, transitionTimingFunction: `cubic-bezier(${h1}, ${h2}, ${h3}, ${h4})` } as unknown as ViewStyle;
export function useWebHover(): ViewStyle {
  const reduced = useReducedMotion();
  return Platform.OS === "web" && !reduced ? WEB_HOVER : {};
}

// The rows of a list plus the ones that just left it, still drawn where they were with `leaving`
// set, until `gone(key)` says they have folded away (Collapse's onClosed). A new `listId` (another tab,
// another filter) starts afresh, and so does a change that removes more than a few rows at once:
// those just go.
export function useLeaving<T>(listId: string, items: readonly T[], keyOf: (item: T) => string): { rows: { item: T; leaving: boolean }[]; gone(key: string): void } {
  const reduced = useReducedMotion();
  const shown = useRef<{ listId: string; rows: { item: T; leaving: boolean }[] }>({ listId, rows: items.map((item) => ({ item, leaving: false })) });
  const done = useRef(new Set<string>());
  const [, redraw] = useState(0);
  let rows: { item: T; leaving: boolean }[];
  if (shown.current.listId !== listId || reduced) {
    done.current = new Set();
    rows = items.map((item) => ({ item, leaving: false }));
  } else {
    for (const item of items) done.current.delete(keyOf(item));
    rows = mergeLeaving(
      shown.current.rows.map((row) => row.item),
      items,
      keyOf,
      done.current,
    );
    if (rows.filter((row) => row.leaving).length > MAX_ARRIVING) rows = items.map((item) => ({ item, leaving: false }));
  }
  shown.current = { listId, rows };
  return {
    rows,
    gone(key: string) {
      done.current.add(key);
      redraw((n) => n + 1);
    },
  };
}

// Whether the pointer is over a Pressable: react-native-web passes `hovered` to the style callback
// (React Native's types only know `pressed`); always false on a phone.
export function isHovered(state: { pressed: boolean }): boolean {
  return Boolean((state as { hovered?: boolean }).hovered);
}
