import assert from "node:assert/strict";
import { test } from "node:test";
import type { IssueCard } from "../shared/contracts.ts";
import { groupByCategory } from "./board.ts";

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
