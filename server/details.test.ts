import assert from "node:assert/strict";
import { test } from "node:test";
import { buildDetails } from "./details.ts";

const issue = {
  labels: [{ id: "l1", name: "bug", color: "#f97316" }],
  blocked_by: [
    { id: "b1", identifier: "ABC-1", status: "in_progress", via: "manual" },
    { id: "b2", identifier: "ABC-2", status: "todo", via: "stage" },
  ],
  blocking: [],
  due_date: "2026-12-10",
  start_date: null,
  stage: 2,
  creator_id: "u1",
  created_at: "2026-12-01T00:00:00Z",
  updated_at: "2026-12-02T00:00:00Z",
  properties: { "p-size": "L", "p-tags": ["a", "b"], "p-empty": null },
};

test("maps a ticket's raw fields to the details panel, naming people and custom properties", () => {
  const details = buildDetails(issue, {
    people: new Map([["u1", "Sam"]]),
    projectTitle: "Infra",
    parent: { id: "p", identifier: "ABC-0", title: "Parent" },
    subIssues: 3,
    propertyNames: new Map([["p-size", "Size"]]),
  });
  assert.deepEqual(details.labels, [{ id: "l1", name: "bug", color: "#f97316" }]);
  assert.deepEqual(details.blockedBy, [
    { id: "b1", identifier: "ABC-1", status: "in_progress", manual: true },
    { id: "b2", identifier: "ABC-2", status: "todo", manual: false },
  ]);
  assert.equal(details.createdBy, "Sam");
  assert.equal(details.project, "Infra");
  assert.equal(details.subIssues, 3);
  assert.equal(details.stage, 2);
  assert.deepEqual(details.properties, [
    { name: "Size", value: "L" },
    { name: "p-tags", value: "a, b" },
  ]);
});
