// When a page may scroll on its own (issue #113). Pure, so it is tested.
//
// A page scrolls by itself only to finish something the user asked for: sending a comment (to show
// it), tapping Latest or the title, opening a reply box (to bring it out from under the keyboard),
// and opening a ticket at its newest activity. Each of those is an intent. While an intent is live,
// a later layout (Markdown sizing, the keyboard settling, the composer emptying) may correct its
// scroll; once its window has passed, or the moment the user scrolls, it is gone. Nothing else (a
// keystroke, a re-render, a live refresh, a row changing height, a box staying focused, the
// keyboard changing size) ever scrolls the page.

export type Intent = "initial" | "highlight" | "send" | "reveal";

export interface AutoScroll {
  intent: Intent | null;
  // The intent may act until then (ms).
  until: number;
  // Its target has been laid out, so its short settling window has started.
  settled: boolean;
  // Scroll events before then are the page's own scroll, not the user's.
  ownUntil: number;
}

export const IDLE: AutoScroll = { intent: null, until: 0, settled: false, ownUntil: 0 };

// How long the page's own scroll keeps sending scroll events.
export const OWN_SCROLL_MS = { animated: 600, instant: 150 };

// The user did something that should end with the page showing `intent`'s target. It lasts at most
// `maxMs`; `settle` shortens that once the target is laid out.
export function begin(state: AutoScroll, intent: Intent, now: number, maxMs: number): AutoScroll {
  return { ...state, intent, until: now + maxMs, settled: false };
}

// The target is laid out: from now on the intent has at most `ms` more to correct its scroll.
export function settle(state: AutoScroll, now: number, ms: number): AutoScroll {
  if (state.intent === null || state.settled) return state;
  return { ...state, until: Math.min(state.until, now + ms), settled: true };
}

// Whether a trigger (a layout, a content size change, the keyboard moving) may scroll the page for
// `intent`. Only while that intent is live: any other trigger, or any later one, may not.
export function mayScroll(state: AutoScroll, intent: Intent, now: number): boolean {
  return state.intent === intent && now <= state.until;
}

// The page scrolled itself: its scroll events for a moment are not the user's.
export function scrolled(state: AutoScroll, now: number, animated: boolean): AutoScroll {
  return { ...state, ownUntil: Math.max(state.ownUntil, now + (animated ? OWN_SCROLL_MS.animated : OWN_SCROLL_MS.instant)) };
}

// A scroll event. Outside the page's own scroll it is the user's (wheel, drag, keyboard paging, the
// browser keeping the caret in view), which cancels any intent at once.
export function scrollEvent(state: AutoScroll, now: number): { state: AutoScroll; user: boolean } {
  if (now <= state.ownUntil) return { state, user: false };
  return { state: cancel(state), user: true };
}

// The user started to drag (native): always theirs, even mid-way through the page's own scroll.
export function cancel(state: AutoScroll): AutoScroll {
  return state.intent === null ? state : { ...state, intent: null, until: 0, settled: false };
}

// Keeping what the user reads still when something above it grows or shrinks (a reply arriving in
// an older thread, a run row changing height). The browser anchors scrolling itself; React Native
// does not, so the ticket page does it there. `anchor` is where the item across the top edge of the
// view started, relative to that edge, when the user last scrolled; `top` is where it starts now in
// the content and `y` the scroll offset now. The returned offset puts it back; null when it has not
// moved.
export function anchorOffset(anchor: { offset: number }, now: { top: number; y: number }, tolerance = 1): number | null {
  const shift = now.top - now.y - anchor.offset;
  if (Math.abs(shift) <= tolerance) return null;
  return Math.max(0, now.y + shift);
}

// The item to keep still: the one across the top edge of the view. None at the top of the page, or
// when the top edge is between items: whatever changes then is in view, where the user sees it.
// `spans` are the items' edges in content coordinates.
export function pickAnchor(spans: Iterable<[string, { top: number; bottom: number }]>, y: number): { id: string; offset: number } | null {
  if (y <= 0) return null;
  for (const [id, span] of spans) {
    if (span.top <= y && span.bottom > y) return { id, offset: span.top - y };
  }
  return null;
}

// A chat follows its newest message while you are at the end of it. Any scroll up of yours (even a
// short one, still near the end) stops that until you are back at the very end; scrolling down to
// near the end resumes it. `distance` is how far the view's bottom is from the content's end.
export function atChatEnd(previous: { atEnd: boolean; y: number }, next: { y: number; distance: number }, near = 48): boolean {
  if (next.distance <= 2) return true;
  if (next.y < previous.y - 1) return false;
  if (next.y > previous.y + 1) return next.distance <= near;
  return previous.atEnd && next.distance <= near;
}
