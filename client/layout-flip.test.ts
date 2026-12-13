import assert from "node:assert/strict";
import { test } from "node:test";
import { justFlipped, noteLayout, recallScroll, rememberScroll } from "./layout-flip.ts";

test("a scroll is recalled only by a mount that follows a layout flip", () => {
  noteLayout(true, 1_000);
  rememberScroll("ticket:a", 900, 3600);
  assert.equal(recallScroll("ticket:a", 2_000), null);
  noteLayout(false, 3_000);
  assert.equal(justFlipped(4_000), true);
  assert.equal(recallScroll("ticket:a", 4_000), 0.25);
  assert.equal(recallScroll("ticket:b", 4_000), null);
  assert.equal(recallScroll("ticket:a", 3_000 + 20_000), null);
});

test("a zero that arrives with the flip does not replace where the page was", () => {
  noteLayout(true, 10_000);
  rememberScroll("ticket:z", 500, 2000, 10_500);
  noteLayout(false, 11_000);
  rememberScroll("ticket:z", 0, 2000, 11_050);
  assert.equal(recallScroll("ticket:z", 11_100), 0.25);
  rememberScroll("ticket:y", 400, 2000, 5_000);
  rememberScroll("ticket:y", 0, 2000, 11_100 + 5_000);
  assert.equal(recallScroll("ticket:y", 16_200), null);
});
