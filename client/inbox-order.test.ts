import assert from "node:assert/strict";
import { test } from "node:test";
import { forgetPlaceBack, isPlacedBack, keepOrder, placeBack, resetOrder, stableOrder } from "./inbox-order.ts";

test("stableOrder: first time newest first, then new keys on top and the rest where they were", () => {
  assert.deepEqual(stableOrder(null, ["a", "b", "c"]), ["a", "b", "c"]);
  // "c" got a newer event (it would sort first): it stays put.
  assert.deepEqual(stableOrder(["a", "b", "c"], ["c", "a", "b"]), ["a", "b", "c"]);
  // "d" is new to the list: on top. "b" went (archived): it keeps its place in what is remembered.
  assert.deepEqual(stableOrder(["a", "b", "c"], ["c", "d", "a"]), ["d", "a", "b", "c"]);
  assert.deepEqual(stableOrder(["a"], []), ["a"]);
});

test("stableOrder: a row that left comes back in its place only when Undo brings it back (issue #151)", () => {
  const gone = new Set(["b"]);
  // Undo: where it was.
  assert.deepEqual(stableOrder(["a", "b", "c"], ["b", "a", "c"], gone, (key) => key === "b"), ["a", "b", "c"]);
  // Back any other way (a snooze ran out): new, on top.
  assert.deepEqual(stableOrder(["a", "b", "c"], ["b", "a", "c"], gone), ["b", "a", "c"]);
});

test("keepOrder remembers per list until reset, and passes rows through while loading", () => {
  const rows = (...keys: string[]) => keys.map((key) => ({ key }));
  const keys = (list: { key: string }[]) => list.map((row) => row.key);
  resetOrder("t");
  assert.deepEqual(keys(keepOrder("t", rows("b", "a"), false)), ["b", "a"]);
  assert.deepEqual(keys(keepOrder("t", rows("a", "b"), true)), ["a", "b"]);
  assert.deepEqual(keys(keepOrder("t", rows("b", "c", "a"), true)), ["c", "a", "b"]);
  // Idempotent: rendering twice gives the same order.
  assert.deepEqual(keys(keepOrder("t", rows("b", "c", "a"), true)), ["c", "a", "b"]);
  assert.deepEqual(keys(keepOrder("other", rows("b", "c", "a"), true)), ["b", "c", "a"]);
  resetOrder("t");
  assert.deepEqual(keys(keepOrder("t", rows("b", "c", "a"), true)), ["b", "c", "a"]);
});

test("keepOrder: archive then Undo puts the row back where it was, in every list that had it", () => {
  const rows = (...keys: string[]) => keys.map((key) => ({ key }));
  const keys = (list: { key: string }[]) => list.map((row) => row.key);
  resetOrder("u");
  resetOrder("u2");
  keepOrder("u", rows("a", "b", "c", "d"), true);
  keepOrder("u2", rows("a", "b", "c", "d"), true);
  // "b" archived: gone from the list.
  assert.deepEqual(keys(keepOrder("u", rows("a", "c", "d"), true)), ["a", "c", "d"]);
  // Undo: back in its place, though its newest event would sort it elsewhere.
  placeBack("b", 1000);
  assert.ok(isPlacedBack("b", 2000));
  assert.ok(!isPlacedBack("b", 1000 + 61_000));
  placeBack("b");
  assert.deepEqual(keys(keepOrder("u", rows("b", "a", "c", "d"), true)), ["a", "b", "c", "d"]);
  // A list that never saw it leave keeps it too.
  assert.deepEqual(keys(keepOrder("u2", rows("b", "a", "c", "d"), true)), ["a", "b", "c", "d"]);
  // Archived again, then back without Undo (unarchived elsewhere): on top, as a new row.
  forgetPlaceBack("b");
  keepOrder("u", rows("a", "c", "d"), true);
  assert.deepEqual(keys(keepOrder("u", rows("a", "b", "c", "d"), true)), ["b", "a", "c", "d"]);
});
