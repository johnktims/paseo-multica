// Pure keyboard geometry for keyboard.tsx, kept free of React Native so it can be unit-tested.
// All values are in window coordinates (points / dp), y growing downwards.

// Space left between a revealed input and the keyboard or the scroll view's edge.
export const REVEAL_MARGIN = 12;

export interface KeyboardFrame {
  screenY: number;
  height: number;
}

// The y of the keyboard's top edge, or null when no keyboard covers the window. iOS reports a hiding
// keyboard as a frame that starts at the bottom of the screen, so a screenY at or below the window's
// bottom means hidden. A missing screenY (0) falls back to `windowHeight - height`.
export function keyboardTop(frame: KeyboardFrame | null | undefined, windowHeight: number): number | null {
  if (!frame || !(frame.height > 0) || frame.screenY >= windowHeight) return null;
  const top = frame.screenY > 0 ? frame.screenY : windowHeight - frame.height;
  return top > 0 ? top : null;
}

// How much of a view whose bottom edge is at `viewBottom` the keyboard covers. Zero when the host or
// the OS has already moved or resized the view clear of the keyboard, so the offset is never doubled.
export function keyboardOverlap(viewBottom: number | null, top: number | null): number {
  if (viewBottom === null || top === null) return 0;
  return Math.max(0, Math.round(viewBottom - top));
}

export interface RevealInput {
  // The focused input's frame.
  targetTop: number;
  targetBottom: number;
  // The scroll view's frame.
  viewportTop: number;
  viewportBottom: number;
  // The keyboard's top edge, or null when it is hidden.
  keyboardTop: number | null;
  margin?: number;
}

// How far to scroll (positive: down) so the input sits inside the part of the scroll view the keyboard
// leaves visible. The input's bottom edge wins over its top: a tall, growing multiline input keeps its
// last line (where the caret is) in view.
export function revealDelta({ targetTop, targetBottom, viewportTop, viewportBottom, keyboardTop: top, margin = REVEAL_MARGIN }: RevealInput): number {
  const visibleBottom = top === null ? viewportBottom : Math.min(viewportBottom, top);
  if (visibleBottom <= viewportTop) return 0;
  const below = targetBottom + margin - visibleBottom;
  if (below > 0) return Math.round(below);
  const above = targetTop - margin - viewportTop;
  if (above < 0) return Math.round(above);
  return 0;
}
