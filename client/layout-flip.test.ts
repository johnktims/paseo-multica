import assert from "node:assert/strict";
import { test } from "node:test";
import { justFlipped, noteLayout, recallAnchor, recallScroll, rememberAnchor, rememberScroll } from "./layout-flip.ts";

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

test("a list's top row is recalled after a flip, not the rows the old list reports as the window resizes", () => {
  noteLayout(true, 300_000);
  noteLayout(true, 330_000);
  rememberAnchor("pr:files", { path: "a.ts", line: 40 }, 330_100);
  assert.equal(recallAnchor("pr:files", 330_200), null);
  // The resize: the old list scrolls to its end, then to the top, just before the flip is noted.
  rememberAnchor("pr:files", { path: "a.ts", line: 2990 }, 330_900);
  rememberAnchor("pr:files", null, 330_950);
  noteLayout(false, 331_000);
  assert.deepEqual(recallAnchor("pr:files", 331_100), { path: "a.ts", line: 40 });
  // The new list, restored there, then the next flip.
  rememberAnchor("pr:files", null, 331_050);
  rememberAnchor("pr:files", { path: "a.ts", line: 41 }, 331_300);
  noteLayout(true, 333_000);
  assert.deepEqual(recallAnchor("pr:files", 333_100), { path: "a.ts", line: 41 });
  // Scrolled back to the top well before a flip: the top.
  rememberAnchor("pr:files", null, 334_000);
  noteLayout(false, 336_000);
  assert.equal(recallAnchor("pr:files", 336_100), null);
  assert.equal(recallAnchor("pr:files", 336_000 + 20_000), null);
});
