// A phone turned to landscape (or an iPad's split changed) can flip `layout.compact`: Paseo then draws
// the other layout's tree and every component mounts afresh (issue #187). What the user typed lives in
// drafts.ts; this keeps where a long page was scrolled to, and whether this mount follows a flip, so
// a page restores its scroll after a rotation and not when it is opened or revisited the ordinary way.
const KEY = Symbol.for("paseo-plugin-multica.layout-flip");

interface Flip {
  compact: boolean | null;
  flippedAt: number;
  // Where each page was scrolled to, as a fraction of its content (the other layout wraps text
  // differently, so the same offset in pixels would land somewhere else).
  scrolls: Map<string, { fraction: number; before: number; at: number }>;
}

function flip(): Flip {
  const scope = globalThis as unknown as Record<symbol, Flip | undefined>;
  return (scope[KEY] ??= { compact: null, flippedAt: 0, scrolls: new Map() });
}

// Called by every screen as it draws, with its layout.
export function noteLayout(compact: boolean, now = Date.now()) {
  const state = flip();
  if (state.compact !== null && state.compact !== compact) state.flippedAt = now;
  state.compact = compact;
}

export function justFlipped(now = Date.now(), withinMs = 15_000): boolean {
  const state = flip();
  return state.flippedAt > 0 && now - state.flippedAt < withinMs;
}

// Identifies which layout change a remounted view can restore state for.
export function recentLayoutFlip(): number | null {
  return justFlipped() ? flip().flippedAt : null;
}

// Resizing the window makes the browser report a scroll to the top as the old tree goes, so the last
// non-zero place is kept beside it, and a mount right after a flip prefers it to a zero that arrived
// with the flip.
export function rememberScroll(key: string, y: number, content: number, now = Date.now()) {
  // A scroll past the content is the page mid-layout, not a place.
  if (content <= 0 || y >= content) return;
  const last = flip().scrolls.get(key);
  const fraction = y / content;
  flip().scrolls.set(key, { fraction, before: fraction > 0 ? fraction : (last?.fraction || last?.before || 0), at: now });
}

// The fraction of its content `key` was scrolled to, only for a mount that follows a layout flip.
export function recallScroll(key: string, now = Date.now()): number | null {
  const saved = flip().scrolls.get(key);
  if (!saved || !justFlipped(now)) return null;
  const fromFlip = saved.fraction === 0 && Math.abs(saved.at - flip().flippedAt) < 3000;
  const fraction = fromFlip ? saved.before : saved.fraction;
  return fraction > 0 ? fraction : null;
}
