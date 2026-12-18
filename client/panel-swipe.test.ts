import assert from "node:assert/strict";
import { test } from "node:test";
import { claimsPanelSwipe, claimsPanelSwipeFirst, finishesPanelSwipe, PANEL_EDGE, staysSideways } from "./panel-swipe.ts";

test("a clear sideways drag in the panel's direction is claimed; vertical or backwards drags are not", () => {
  assert.equal(claimsPanelSwipe(1, { dx: 20, dy: 4, x0: 200 }), true);
  assert.equal(claimsPanelSwipe(-1, { dx: -20, dy: 4, x0: 200 }), true);
  assert.equal(claimsPanelSwipe(1, { dx: -20, dy: 4, x0: 200 }), false);
  assert.equal(claimsPanelSwipe(-1, { dx: 20, dy: 4, x0: 200 }), false);
  // Scrolling the list stays a scroll.
  assert.equal(claimsPanelSwipe(1, { dx: 20, dy: 15, x0: 200 }), false);
  assert.equal(claimsPanelSwipe(1, { dx: 8, dy: 0, x0: 200 }), false);
});

test("only an edge swipe is taken before what is under the finger", () => {
  // Right swipe from the left edge (the ticket going back to the Inbox).
  assert.equal(claimsPanelSwipeFirst(1, { dx: 20, dy: 0, x0: PANEL_EDGE }), true);
  assert.equal(claimsPanelSwipeFirst(1, { dx: 20, dy: 0, x0: PANEL_EDGE + 1 }), false);
  // The drawer's right edge is left to Paseo, which closes the drawer there.
  assert.equal(claimsPanelSwipeFirst(-1, { dx: -20, dy: 0, x0: 380 }), false);
});

test("a swipe switches when it travels far enough or flicks", () => {
  assert.equal(finishesPanelSwipe(1, { dx: 60, dy: 0, vx: 0 }), true);
  assert.equal(finishesPanelSwipe(1, { dx: 59, dy: 0, vx: 0.2 }), false);
  assert.equal(finishesPanelSwipe(1, { dx: 30, dy: 0, vx: 0.6 }), true);
  assert.equal(finishesPanelSwipe(1, { dx: 20, dy: 0, vx: 2 }), false);
  assert.equal(finishesPanelSwipe(-1, { dx: -60, dy: 0, vx: 0 }), true);
  assert.equal(finishesPanelSwipe(-1, { dx: -30, dy: 0, vx: -0.6 }), true);
  assert.equal(finishesPanelSwipe(-1, { dx: 80, dy: 0, vx: 0 }), false);
});

test("a swipe that drifts into a vertical drag never switches", () => {
  // Right 65 px, then down and right to 120 across, 200 down (a scroll that began sideways).
  assert.equal(staysSideways(65, 0), true);
  assert.equal(staysSideways(120, 200), false);
  assert.equal(finishesPanelSwipe(1, { dx: 120, dy: 200, vx: 0.8 }), false);
  // Drifted mid-gesture and back to sideways by release: still no switch.
  assert.equal(finishesPanelSwipe(1, { dx: 140, dy: 10, vx: 0.8 }, true), false);
});
