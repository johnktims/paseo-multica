import assert from "node:assert/strict";
import { test } from "node:test";
import { firstEdge, nextEdge, nextStep, PROGRESSIVE_FIRST, PROGRESSIVE_MIN, STEP_TARGET_MS, stepFor, windowOf } from "./progressive.ts";

const ids = (n: number) => Array.from({ length: n }, (_, index) => `c${index}`);

test("short lists, and 'all', draw everything at once", () => {
  assert.equal(firstEdge(ids(PROGRESSIVE_MIN), "end"), null);
  assert.equal(firstEdge(ids(100), "all"), null);
  assert.deepEqual(windowOf(ids(100), "start", null), { first: 0, last: 99, complete: true });
});

test("from the end: the newest few first, then steps back to the top", () => {
  const list = ids(100);
  let edge = firstEdge(list, "end");
  assert.deepEqual(windowOf(list, "end", edge), { first: 100 - PROGRESSIVE_FIRST, last: 99, complete: false });
  edge = nextEdge(list, "end", edge, 30);
  assert.equal(windowOf(list, "end", edge).first, 100 - PROGRESSIVE_FIRST - 30);
  edge = nextEdge(list, "end", edge, 100);
  assert.equal(edge, null);
  assert.equal(windowOf(list, "end", edge).complete, true);
});

test("from the end: an item arriving keeps the first drawn and grows the window by it", () => {
  const list = ids(100);
  const edge = firstEdge(list, "end");
  const shown = windowOf([...list, "new"], "end", edge);
  assert.equal(shown.first, 100 - PROGRESSIVE_FIRST);
  assert.equal(shown.last, 100);
});

test("from the start: the top first; an item arriving waits for the fill", () => {
  const list = ids(100);
  const edge = firstEdge(list, "start");
  assert.deepEqual(windowOf([...list, "new"], "start", edge), { first: 0, last: PROGRESSIVE_FIRST - 1, complete: false });
  assert.equal(nextEdge(list, "start", edge, 200), null);
});

test("an edge that went away draws everything", () => {
  assert.equal(windowOf(ids(100), "end", "gone").complete, true);
});

test("steps grow when cheap and shrink when slow, within bounds", () => {
  assert.equal(nextStep(10, STEP_TARGET_MS), 10);
  assert.equal(nextStep(10, STEP_TARGET_MS * 2), 5);
  assert.equal(nextStep(10, 1000), 1);
  assert.ok(nextStep(10, 1) <= 40);
  assert.equal(nextStep(10, 0), 20);
});

test("a step fits the idle time it lands in", () => {
  assert.equal(stepFor(20, STEP_TARGET_MS), 20);
  assert.equal(stepFor(20, 50), 20);
  assert.equal(stepFor(20, STEP_TARGET_MS / 2), 10);
  assert.equal(stepFor(20, 0), 1);
});

test("weights: the first draw stops before an item that would not fit, but always holds one", () => {
  const list = ids(100);
  const heavy = (index: number) => (index === 2 ? 16 : 1);
  assert.equal(firstEdge(list, "start", heavy), "c1");
  assert.equal(firstEdge(list, "start", () => 1), firstEdge(list, "start"));
  assert.equal(firstEdge(list, "start", () => 40), "c0");
  assert.equal(firstEdge(list, "end", (index) => (index === 97 ? 16 : 1)), "c98");
  assert.equal(firstEdge(list, "end", () => 1), firstEdge(list, "end"));
});

test("weights: a short list draws at once only when it is light", () => {
  const list = ids(18);
  assert.equal(firstEdge(list, "start", () => 1), null);
  const code = (index: number) => (index % 4 === 1 ? 14 : 1);
  const edge = firstEdge(list, "start", code);
  assert.equal(edge, "c0");
  assert.deepEqual(windowOf(list, "start", edge), { first: 0, last: 0, complete: false });
  assert.equal(firstEdge(list, "end", code), "c17");
  assert.equal(firstEdge(list, "all", code), null);
  // The fill reaches the end of a short list as of a long one.
  assert.equal(nextEdge(list, "start", edge, 40), null);
});
