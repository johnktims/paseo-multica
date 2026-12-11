import assert from "node:assert/strict";
import { test } from "node:test";
import { agentStartNote, orderStatuses, statusForColumn } from "./statuses.ts";

test("orders statuses by board category, custom ones after their built-in, cancelled last", () => {
  const statuses = [
    { key: "cancelled", name: "Cancelled", category: "cancelled", position: 0 },
    { key: "drafting", name: "Drafting", category: "in_progress", position: 1 },
    { key: "done", name: "Done", category: "done", position: 0 },
    { key: "todo", name: "Todo", category: "todo", position: 0 },
    { key: "in_progress", name: "In Progress", category: "in_progress", position: 0 },
    { key: "backlog", name: "Backlog", category: "backlog", position: 0 },
  ];
  assert.deepEqual(orderStatuses(statuses).map((s) => s.key), ["backlog", "todo", "in_progress", "drafting", "done", "cancelled"]);
});

test("a drop into a column picks that category's first status in the ticket's workflow", () => {
  const workflow = [
    { key: "todo", name: "Todo", category: "todo", position: 0 },
    { key: "review", name: "Review", category: "in_progress", position: 2 },
    { key: "theory", name: "Theory", category: "in_progress", position: 1 },
    { key: "done", name: "Done", category: "done", position: 0 },
  ];
  assert.equal(statusForColumn(workflow, "in_progress"), "theory");
  assert.equal(statusForColumn(workflow, "todo"), "todo");
  assert.equal(statusForColumn(workflow, "in_review"), null);
});

// Issue #154: a ticket created with an agent preassigned started a run with no notice.
test("the create form says an assigned agent starts, except in Backlog", () => {
  assert.equal(agentStartNote("Builder", null), "Builder starts working on it when you create it.");
  assert.equal(agentStartNote("Builder", "todo"), "Builder starts working on it when you create it.");
  assert.equal(agentStartNote("Builder", "in_review"), "Builder starts working on it when you create it.");
  assert.equal(agentStartNote("Builder", "backlog"), null);
  assert.equal(agentStartNote(null, "todo"), null);
});
