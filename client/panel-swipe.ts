// A phone with the Multica sidebar selected has two places: the sidebar's Inbox and the ticket it
// opened (the workspace view). A horizontal swipe switches between them: right from the ticket shown
// over the drawer back to the Inbox; left from the Inbox, which Paseo's own gesture answers by closing
// the drawer, so the plugin puts the last ticket in the workspace under it. From there Paseo's swipe
// right opens the drawer again. Inbox rows that swipe to Archive keep that swipe.

// How far in from the edge a swipe counts as an edge swipe, beating whatever is under the finger.
export const PANEL_EDGE = 40;
// How far a swipe must travel, or how far at what speed, to switch.
const SWITCH_AT = 60;
const FLICK_AT = 24;
const FLICK_SPEED = 0.5;

export type PanelDirection = 1 | -1;

export interface PanelGesture {
  dx: number;
  dy: number;
  // Where the touch started, in page coordinates.
  x0: number;
}

function sideways(direction: PanelDirection, gesture: PanelGesture): boolean {
  return direction * gesture.dx > 12 && Math.abs(gesture.dx) > Math.abs(gesture.dy) * 2;
}

// The capture phase runs before anything under the finger: only a right swipe from the left edge
// (the iOS Back gesture's place) is taken there.
export function claimsPanelSwipeFirst(direction: PanelDirection, gesture: PanelGesture): boolean {
  return direction === 1 && sideways(direction, gesture) && gesture.x0 <= PANEL_EDGE;
}

// The bubble phase runs after rows and other handlers passed on it: any clear sideways drag.
export function claimsPanelSwipe(direction: PanelDirection, gesture: PanelGesture): boolean {
  return sideways(direction, gesture);
}

// Whether a claimed swipe is still sideways. Checked on every move and at release: a drag that
// drifts into a mostly vertical one (a scroll that began sideways) never switches.
export function staysSideways(dx: number, dy: number): boolean {
  return Math.abs(dx) > Math.abs(dy) * 2;
}

// At release: far enough, or a flick, still in the panel's direction and never drifted.
export function finishesPanelSwipe(direction: PanelDirection, gesture: { dx: number; dy: number; vx: number }, drifted = false): boolean {
  if (drifted || !staysSideways(gesture.dx, gesture.dy)) return false;
  const travel = direction * gesture.dx;
  return travel >= SWITCH_AT || (travel >= FLICK_AT && direction * gesture.vx >= FLICK_SPEED);
}
