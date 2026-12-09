import assert from "node:assert/strict";
import { test } from "node:test";
import { keepOrder, resetOrder, stableOrder } from "./inbox-order.ts";

test("stableOrder: first time newest first, then new keys on top and the rest where they were", () => {
  assert.deepEqual(stableOrder(null, ["a", "b", "c"]), ["a", "b", "c"]);
  // "c" got a newer event (it would sort first): it stays put.
  assert.deepEqual(stableOrder(["a", "b", "c"], ["c", "a", "b"]), ["a", "b", "c"]);
  // "d" is new to the list: on top. "b" went (archived): the rest close up.
  assert.deepEqual(stableOrder(["a", "b", "c"], ["c", "d", "a"]), ["d", "a", "c"]);
  assert.deepEqual(stableOrder(["a"], []), []);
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
