import assert from "node:assert/strict";
import { test } from "node:test";
import type { IssueCard } from "../shared/contracts.ts";
import { buildNavigationQueue, buildQueue, categoriesIncluding, queuePages, wrapIndex } from "./queue.ts";

const card = (id: string, statusCategory: string, lastActivityAt: string): IssueCard => ({
  id,
  identifier: id,
  title: id,
  statusCategory,
  statusName: statusCategory,
  statusKey: "todo",
  priority: "none",
  assigneeName: null,
  assigneeId: null,
  assigneeType: null,
  creatorId: null,
  blockedCount: 0,
  projectId: null,
  lastActivityAt,
});

const issues = [
  card("todo-new", "todo", "2026-12-03T05:00:00Z"),
  card("progress-old", "in_progress", "2026-12-01T00:00:00Z"),
  card("review", "in_review", "2026-12-03T06:00:00Z"),
  card("progress-new", "in_progress", "2026-12-03T00:00:00Z"),
  card("todo-old", "todo", "2026-12-02T00:00:00Z"),
  card("backlog", "backlog", "2026-12-03T07:00:00Z"),
];

test("puts in progress before to do, newest activity first inside each status", () => {
  assert.deepEqual(
    buildQueue(issues, ["in_progress", "todo"]).map((issue) => issue.id),
    ["progress-new", "progress-old", "todo-new", "todo-old"],
  );
});

test("includes only the selected statuses, in queue order regardless of selection order", () => {
  assert.deepEqual(
    buildQueue(issues, ["todo", "in_review"]).map((issue) => issue.id),
    ["review", "todo-new", "todo-old"],
  );
  assert.deepEqual(buildQueue(issues, []), []);
});

test("pages wrap around, so the slot after the last ticket is the first", () => {
  assert.deepEqual(queuePages(0, 3), { slots: [2, 0, 1], currentPage: 1 });
  assert.deepEqual(queuePages(2, 3), { slots: [1, 2, 0], currentPage: 1 });
  assert.deepEqual(queuePages(0, 1), { slots: [0], currentPage: 0 });
  assert.deepEqual(queuePages(0, 0), { slots: [], currentPage: 0 });
});

test("moving past either end wraps to the other end", () => {
  assert.equal(wrapIndex(3, 3), 0);
  assert.equal(wrapIndex(-1, 3), 2);
  assert.equal(wrapIndex(1, 3), 1);
  assert.equal(wrapIndex(5, 0), 0);
});

test("opening a ticket whose status is not selected adds that status so the ticket stays in the queue", () => {
  assert.deepEqual(categoriesIncluding(["in_progress", "todo"], "backlog"), ["in_progress", "todo", "backlog"]);
  assert.deepEqual(categoriesIncluding(["in_progress", "todo"], "todo"), ["in_progress", "todo"]);
});

test("previous / next follow the active view, and keep the ticket you are on", () => {
  const me = { userId: "u-me", agentIds: ["a-mine"] };
  const mine = { ...card("mine", "todo", "2026-12-03T01:00:00Z"), assigneeId: "u-me", assigneeType: "member" };
  const others = { ...card("others", "todo", "2026-12-03T02:00:00Z"), assigneeId: "u-x", assigneeType: "member" };
  const running = { ...card("running", "in_progress", "2026-12-03T03:00:00Z"), assigneeId: "u-x", activity: { state: "running" as const } };
  const all = [mine, others, running];
  const ids = (view: "all" | "mine" | "working", current: string) =>
    buildNavigationQueue(all, view, me, ["in_progress", "todo"], current).map((issue) => issue.id);
  assert.deepEqual(ids("all", "mine"), ["running", "others", "mine"]);
  assert.deepEqual(ids("mine", "mine"), ["mine"]);
  assert.deepEqual(ids("working", "running"), ["running"]);
  assert.deepEqual(ids("working", "mine"), ["running", "mine"]);
});
