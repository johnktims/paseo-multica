import assert from "node:assert/strict";
import { test } from "node:test";
import type { IssueCard } from "../shared/contracts.ts";
import { BOARD_PAGE, BURST_STEP, columnsToRight, columnWidthFor, groupByCategory, restoreLimit, settledCount, shortCardAge } from "./board.ts";

const card = (id: string, statusCategory: string, statusName = statusCategory): IssueCard => ({
  id,
  identifier: id,
  title: id,
  statusCategory,
  statusName,
  statusKey: "todo",
  priority: "none",
  assigneeName: null,
  assigneeId: null,
  assigneeType: null,
  creatorId: null,
  blockedCount: 0,
  projectId: null,
  lastActivityAt: null,
});

const issues = [card("a", "todo"), card("b", "in_progress", "Drafting"), card("c", "done"), card("d", "cancelled")];

test("groups by category, hides done and cancelled by default", () => {
  const columns = groupByCategory(issues, false);
  assert.deepEqual(
    columns.map((column) => column.category),
    ["backlog", "todo", "in_progress", "in_review", "blocked"],
  );
  assert.deepEqual(columns.find((column) => column.category === "in_progress")?.issues.map((i) => i.id), ["b"]);
  assert.ok(columns.every((column) => column.issues.every((issue) => issue.statusCategory !== "cancelled")));
});

test("shows done when asked but never cancelled", () => {
  const columns = groupByCategory(issues, true);
  assert.deepEqual(columns.at(-1)?.issues.map((i) => i.id), ["c"]);
  assert.ok(columns.every((column) => column.issues.every((issue) => issue.id !== "d")));
});

test("columnWidthFor: 260 px columns on a board too narrow for four wide ones, else 280", () => {
  assert.equal(columnWidthFor(0), 280, "not measured yet");
  assert.equal(columnWidthFor(900), 260);
  assert.equal(columnWidthFor(1150), 260);
  assert.equal(columnWidthFor(1300), 280);
  assert.equal(shortCardAge(260), true);
  assert.equal(shortCardAge(280), false);
});

test("columnsToRight counts the columns cut off or out of sight on the right", () => {
  assert.equal(columnsToRight(0, 0, 2000, 260), 0, "no layout yet");
  assert.equal(columnsToRight(0, 1000, 1000, 260), 0, "everything fits");
  assert.equal(columnsToRight(0, 1000, 1003, 260), 0, "within the slack");
  assert.equal(columnsToRight(0, 1000, 1100, 260), 1, "one cut off");
  assert.equal(columnsToRight(0, 1000, 1000 + 2 * 272, 260), 2);
  assert.equal(columnsToRight(544, 1000, 1544, 260), 0, "scrolled to the end");
});

test("coming back to a scrolled board draws enough cards to reach the scroll, not all it had (issue #128)", () => {
  // At the top: a couple of screens' worth (12 drawn first, 23 reach two 1000 px screens).
  assert.equal(restoreLimit(0, 100), 23);
  assert.equal(restoreLimit(0, 10), BOARD_PAGE);
  assert.equal(restoreLimit(4500, 100), 73);
  assert.equal(restoreLimit(4500, 40), 40);
  assert.equal(restoreLimit(50_000, 400), 400);
});

test("a drawn column mounts the new cards it shows at once and BURST_STEP a frame below them", () => {
  const ids = Array.from({ length: 60 }, (_, at) => `t${at}`);
  // The first draw draws every card up to the limit.
  assert.equal(settledCount(ids, 40, null, 0, 900), 40);
  // Nothing new: everything up to the limit.
  assert.equal(settledCount(ids, 40, new Set(ids), 0, 900), 40);
  // All new (a bulk move into the column): a screen of them (900 / 90 + 1 = 11) and none below.
  assert.equal(settledCount(ids, 40, new Set(), 0, 900), 11);
  // The next frames: BURST_STEP more each.
  assert.equal(settledCount(ids, 40, new Set(ids.slice(0, 11)), 0, 900), 11 + BURST_STEP);
  assert.equal(settledCount(ids, 40, new Set(ids.slice(0, 11 + BURST_STEP)), 0, 900), 11 + 2 * BURST_STEP);
  // Already drawn cards below the screen don't count against the step.
  const drawn = new Set(ids.slice(0, 30));
  assert.equal(settledCount(ids, 40, drawn, 0, 900), 30 + BURST_STEP);
  // Cards that left only shift the drawn ones up: nothing new, nothing held back.
  assert.equal(settledCount(ids.slice(5), 40, new Set(ids.slice(0, 45)), 0, 900), 40);
  // Scrolled down: the cards down to that point and a screen more come at once.
  assert.equal(settledCount(ids, 60, new Set(), 1800, 900), 31);
  // The card J / K rest on is always drawn.
  assert.equal(settledCount(ids, 60, new Set(), 0, 900, 45), 46);
  // Fewer cards than the limit.
  assert.equal(settledCount(ids.slice(0, 5), 40, new Set(), 0, 900), 5);
});
