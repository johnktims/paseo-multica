import assert from "node:assert/strict";
import { test } from "node:test";
import { contextBarShown, followOffset, initialScroll, latestItem, latestOffscreen, latestOffset, spanVisible, unseenAfter, type ScrollGeometry } from "./ticket-scroll.ts";
import type { TimelineItem } from "./ticket-timeline.ts";

const comment = (id: string, createdAt: string) => ({ id, createdAt }) as never;
const thread = (id: string, at: string, replies: string[] = []): TimelineItem => ({
  kind: "thread",
  live: [],
  id,
  at,
  thread: { root: comment(id, at), replies: replies.map((reply, index) => comment(`${id}-r${index}`, reply)) } as never,
});
const lines = (id: string, at = "2026-01-01T00:00:00Z"): TimelineItem => ({ kind: "lines", id, collapsed: false, lines: [{ kind: "event", id: `${id}-e`, at, event: {} as never }] });

test("the newest activity: a live run, else the newest comment or timeline event", () => {
  assert.equal(latestItem([]), null);
  assert.deepEqual(latestItem([lines("a")]), { id: "a", key: "lines:a-e" });
  const threads = [thread("t1", "2026-01-01T00:00:00Z", ["2026-01-03T00:00:00Z"]), thread("t2", "2026-01-02T00:00:00Z"), lines("b")];
  // A reply in the older thread is newer than the second thread.
  assert.deepEqual(latestItem(threads), { id: "t1", key: "comment:t1-r0" });
  assert.deepEqual(latestItem([...threads, lines("status", "2026-01-04T00:00:00Z")]), { id: "status", key: "lines:status-e" });
  const live: TimelineItem = { kind: "live", id: "run1", at: "2026-01-01T00:00:00Z", run: { id: "run1" } as never };
  assert.deepEqual(latestItem([...threads, live]), { id: "run1", key: "live:run1" });
  // A run started by a comment in a thread shows in that thread's card.
  const withRun = { ...threads[1]!, live: [{ id: "run2" } as never] } as TimelineItem;
  assert.deepEqual(latestItem([threads[0]!, withRun]), { id: "t2", key: "live:run2" });
});

test("a ticket opens at a highlighted comment first, then the newest activity when the setting is on", () => {
  assert.equal(initialScroll({ highlightCommentId: "c1", openAtLatest: true, hasLatest: true }), "highlight");
  assert.equal(initialScroll({ highlightCommentId: "c1", openAtLatest: false, hasLatest: true }), "highlight");
  assert.equal(initialScroll({ openAtLatest: true, hasLatest: true }), "latest");
  assert.equal(initialScroll({ openAtLatest: true, hasLatest: false }), "top");
  assert.equal(initialScroll({ openAtLatest: false, hasLatest: true }), "top");
});

const page = (change: Partial<ScrollGeometry>): ScrollGeometry => ({ y: 0, viewport: 600, content: 3000, titleBottom: 120, latestTop: 2500, ...change });

test("the context bar shows once the title has scrolled out of view", () => {
  assert.equal(contextBarShown(page({ y: 0 })), false);
  assert.equal(contextBarShown(page({ y: 100 })), false);
  assert.equal(contextBarShown(page({ y: 121 })), true);
  assert.equal(contextBarShown(page({ y: 500, titleBottom: null })), false);
});

test("Jump to latest shows while the newest activity is below the view", () => {
  assert.equal(latestOffscreen(page({ y: 0 })), true);
  assert.equal(latestOffscreen(page({ y: 1950 })), false);
  assert.equal(latestOffscreen(page({ latestTop: null })), false);
  assert.equal(latestOffscreen(page({ viewport: 0 })), false);
});

test("jumping puts the newest activity at the top, as far as the page goes", () => {
  assert.equal(latestOffset(page({})), 2400);
  assert.equal(latestOffset(page({ latestTop: 2900 })), 2400);
  assert.equal(latestOffset(page({ latestTop: 4 })), 0);
});

test("the dot: something newer arrived while scrolled up, cleared once the newest is in view", () => {
  assert.equal(unseenAfter({ key: "a", unseen: false }, { key: "a", offscreen: true }), false);
  assert.equal(unseenAfter({ key: "a", unseen: false }, { key: "b", offscreen: true }), true);
  assert.equal(unseenAfter({ key: "b", unseen: true }, { key: "b", offscreen: true }), true);
  assert.equal(unseenAfter({ key: "b", unseen: true }, { key: "b", offscreen: false }), false);
  // Newer activity arriving while it is in view is seen.
  assert.equal(unseenAfter({ key: "a", unseen: false }, { key: "b", offscreen: false }), false);
  // The first load isn't news.
  assert.equal(unseenAfter({ key: null, unseen: false }, { key: "a", offscreen: true }), false);
});

test("followOffset puts a sent comment's bottom just above the composer, once", () => {
  // Scrolled to the top of a long page; the new comment is far below: its bottom lands 12 above the
  // view's end (where the composer starts).
  assert.equal(followOffset({ top: 1600, bottom: 1700 }, { y: 0, viewport: 600 }), 1112);
  // Already in full view (you were at the bottom, or the layout settled there): the page stays put,
  // so a second layout pass never jumps again.
  assert.equal(followOffset({ top: 1600, bottom: 1700 }, { y: 1112, viewport: 600 }), null);
  // Partly hidden behind the composer: scrolls just enough.
  assert.equal(followOffset({ top: 500, bottom: 620 }, { y: 0, viewport: 600 }), 32);
  // Above the view (a reply in a thread you scrolled past): brought back with its bottom above the composer.
  assert.equal(followOffset({ top: 100, bottom: 200 }, { y: 400, viewport: 600 }), 0);
  // Taller than the view: its start shows.
  assert.equal(followOffset({ top: 1000, bottom: 1800 }, { y: 0, viewport: 600 }), 988);
  // Not laid out yet.
  assert.equal(followOffset({ top: 10, bottom: 20 }, { y: 0, viewport: 0 }), null);
});

test("a live row counts as visible while any part of it is in the viewport", () => {
  const view = { y: 400, viewport: 600 };
  assert.equal(spanVisible({ top: 500, bottom: 560 }, view), true);
  assert.equal(spanVisible({ top: 380, bottom: 420 }, view), true, "partly above");
  assert.equal(spanVisible({ top: 980, bottom: 1040 }, view), true, "partly below");
  assert.equal(spanVisible({ top: 300, bottom: 400 }, view), false, "scrolled out above");
  assert.equal(spanVisible({ top: 1000, bottom: 1060 }, view), false, "below the fold");
  assert.equal(spanVisible({ top: 0, bottom: 60 }, { y: 0, viewport: 0 }), false, "no viewport yet");
});
