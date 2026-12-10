// The plugin's motion: durations and easings measured from Multica's running web app (issue #104;
// the table is in the issue's comments), read from the computed transition and animation styles and
// the keyframes of the elements while an agent worked, a chat replied, an inbox row was archived and
// the chat panel opened. Every animation in client/*.tsx takes its timing from here
// (client/motion.test.ts checks it); the reusable pieces that run them are in client/motion-views.tsx.
//
// Plain data and arithmetic only, so it runs under node's test runner without React Native.

// One-off transitions, in milliseconds.
export const duration = {
  // Row "…" buttons fading in, dialog and overlay enter and exit, a panel closing (Multica: 100 ms).
  fast: 100,
  // Hover and pressed colour, list row background, switch, archive collapse, panel open: 150 ms.
  base: 150,
  // The sidebar's width (collapse/expand): 220 ms.
  slow: 220,
  // Inbox and chat detail fading in: 130 ms.
  fadeIn: 130,
  // The next or previous item sliding in: 160 ms.
  slideIn: 160,
  // A collapsible section's height and opacity: 180 ms.
  collapse: 180,
  // A toast (Undo) sliding in or out: 400 ms.
  toast: 400,
  // A comment's highlight fading after you jump to it, and a new comment's flash: 700 ms.
  highlight: 700,
  // A skeleton waits this long before it shows, so a quick load never flashes one.
  skeletonHold: 200,
  // A host chip refusing to turn off, the last one on: a short sideways shake, all in all 150 ms.
  shake: 150,
  // How long a finished run's row shows its tick or cross before it folds away (the plugin's; Multica
  // drops the row at once and flashes the new comment instead).
  settle: 1200,
} as const;

// Looping animations: one period, in milliseconds.
export const period = {
  // The run row's spinner (Lucide's loader turning): 900 ms per turn on a ticket, 1 s in chat.
  spin: 900,
  spinChat: 1000,
  // The chat "replying" spinner's spokes each fade over 800 ms, 100 ms apart.
  spokes: 800,
  // The chat "agent is replying" pulse.
  pulse: 1600,
  // The light passing over "Working", "Thinking" and a working title.
  shimmer: 2500,
  // The coloured light running round the working chip in a ticket's header.
  beam: 3200,
  // Skeleton bars pulsing.
  skeleton: 2000,
  // Multica's mobile app pulses a dot beside "Working" (0.3 to 1.0 and back over 2 s).
  dot: 2000,
} as const;

// How far things travel, in px. Multica slides rows and details a few pixels, never a whole height.
export const distance = {
  // A new row, comment or message rising into place.
  arrive: 6,
  // A toast or the Latest pill.
  toast: 16,
  // A side panel.
  panel: 24,
} as const;

// Cubic béziers ([x1, y1, x2, y2]) as Multica's stylesheets set them.
export type Bezier = readonly [number, number, number, number];
export const easing = {
  // Colour changes: hover, pressed, switch (Tailwind's default curve).
  standard: [0.4, 0, 0.2, 1],
  // Things appearing: CSS ease-out (the detail fade-in).
  enter: [0, 0, 0.58, 1],
  // Things going: the panel closing.
  exit: [0.4, 0, 1, 1],
  // Things moving into place: rows, dialogs, panels, collapsibles, the next item sliding in.
  emphasised: [0.23, 1, 0.32, 1],
  // Pulses breathing in and out (CSS ease-in-out).
  inOut: [0.42, 0, 0.58, 1],
  // The skeleton's pulse.
  skeleton: [0.4, 0, 0.6, 1],
} as const satisfies Record<string, Bezier>;
export type EasingName = keyof typeof easing;

// Skeleton bars pulse between full and half opacity (Tailwind's animate-pulse).
export const SKELETON_LOW = 0.5;
// The working dot's low point.
export const DOT_LOW = 0.3;
// The replying pulse's low point.
export const PULSE_LOW = 0.4;
// The chat spinner's eight spokes fade from full to this.
export const SPOKE_LOW = 0.16;
export const SPOKES = 8;

// The beam's coloured arc covers the last 140 degrees of a turn (its colours: client/fixed-colors.ts).
export const BEAM_ARC_DEGREES = 140;
export const BEAM_COLOURS = 5;

// The shake: the offsets (px, in order) it moves through, each step taking an equal share of
// duration.shake, ending at rest. Two and a half swings of 3 px either way.
export const shakeOffsets = [3, -3, 3, -3, 0] as const;

// What runs when the user asked for less motion: no movement, at most an opacity change, and no loops
// (Multica sets every duration to 0 under prefers-reduced-motion).
export function durationFor(ms: number, reduced: boolean): number {
  return reduced ? 0 : ms;
}

// The light passing over text `width` px wide: a band about two widths wide whose middle travels from
// one width before the text to three widths after its start over one period, so it crosses the text in
// the first half and the second half rests (Multica's window is six widths wide, translated -66.7% to 0,
// its mask opaque at 50% and clear at 35% and 65%). `layers` softens the edge: each is a narrower window
// over the last, so the middle is brightest.
export function shimmerBand(width: number, layers = 3): { from: number; to: number; windows: { width: number; opacity: number }[] } {
  const half = 0.9 * width;
  // One layer (the web, where each window costs a style update per frame): a narrower, softer band.
  if (layers === 1) return { from: -width, to: 3 * width, windows: [{ width: Math.max(2, Math.round(half)), opacity: 0.75 }] };
  const windows = Array.from({ length: layers }, (_, index) => ({ width: Math.max(2, Math.round((2 * half * (layers - index)) / layers)), opacity: 1 / layers }));
  return { from: -width, to: 3 * width, windows };
}

// The beam's wedges: one per colour, each `arc / colours` degrees wide, ending at the top of the turn.
// `radius` reaches the farthest corner of a w × h box from its middle.
export function beamGeometry(w: number, h: number, colours = BEAM_COLOURS, arc = BEAM_ARC_DEGREES): { radius: number; wedge: number; half: number; angles: number[] } {
  const radius = Math.ceil(Math.hypot(w, h) / 2) + 2;
  const wedge = arc / colours;
  // A wedge is a triangle from the top edge of a 2r square to its middle; `half` is half its top edge.
  const half = Math.ceil(radius * Math.tan(((wedge / 2) * Math.PI) / 180)) + 1;
  const angles = Array.from({ length: colours }, (_, index) => 360 - arc + wedge * index + wedge / 2);
  return { radius, wedge, half, angles };
}

// Rows that came after the list was first drawn, so only they animate in. `seen` holds every key drawn
// so far and is updated; a refresh that brings back the same keys (the 10 s watcher, a live update)
// animates nothing, and on the first draw nothing animates.
export function arrivals(seen: Set<string>, keys: readonly string[], first: boolean): Set<string> {
  const fresh = new Set<string>();
  for (const key of keys) {
    if (!seen.has(key) && !first) fresh.add(key);
    seen.add(key);
  }
  return fresh;
}

// Cap on rows animating in at once: past this (a whole page arriving), they just show.
export const MAX_ARRIVING = 6;

// A list with the rows that just left it still in place (`leaving`), so they can fold away where they
// were instead of vanishing. `gone` holds the leaving rows already folded (dropped here). A row
// that left is put back after the row it followed before.
export function mergeLeaving<T>(previous: readonly T[], next: readonly T[], keyOf: (item: T) => string, gone: ReadonlySet<string>): { item: T; leaving: boolean }[] {
  const nextKeys = new Set(next.map(keyOf));
  const out = next.map((item) => ({ item, leaving: false }));
  let after: string | null = null;
  for (const item of previous) {
    const key = keyOf(item);
    if (nextKeys.has(key)) {
      after = key;
      continue;
    }
    if (gone.has(key)) continue;
    const index = after === null ? 0 : out.findIndex((entry) => keyOf(entry.item) === after) + 1;
    out.splice(index, 0, { item, leaving: true });
    after = key;
  }
  return out;
}
