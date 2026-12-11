import assert from "node:assert/strict";
import { test } from "node:test";
import { createPager } from "./board-pager.ts";
import { BOARD_PAGE, BOARD_PAGE_COMPACT, firstPage } from "./board.ts";

test("the pager tells its listeners when the cards per column change, and only then (issue #135)", () => {
  const pager = createPager(firstPage(false));
  assert.equal(pager.get(), BOARD_PAGE);
  let heard = 0;
  const stop = pager.subscribe(() => (heard += 1));
  pager.set(BOARD_PAGE);
  assert.equal(heard, 0);
  pager.set(BOARD_PAGE + 2);
  assert.equal(pager.get(), BOARD_PAGE + 2);
  assert.equal(heard, 1);
  stop();
  pager.set(BOARD_PAGE + 4);
  assert.equal(heard, 1);
});

test("a phone draws a shorter first page than a wide board", () => {
  assert.equal(firstPage(true), BOARD_PAGE_COMPACT);
  assert.ok(BOARD_PAGE_COMPACT < BOARD_PAGE);
});
