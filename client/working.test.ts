import assert from "node:assert/strict";
import { test } from "node:test";
import type { IssueCard } from "../shared/contracts.ts";
import { workingCards } from "./views.ts";

const card = (id: string, over: Partial<IssueCard> = {}): IssueCard => ({
  id,
  identifier: `LUM-${id}`,
  title: id,
  statusCategory: "in_progress",
  statusName: "In Progress",
  statusKey: "in_progress",
  priority: "none",
  assigneeName: null,
  assigneeId: null,
  assigneeType: null,
  creatorId: null,
  blockedCount: 0,
  projectId: null,
  lastActivityAt: null,
  ...over,
});

test("the Working list keeps tickets with a queued or running agent", () => {
  const cards = [
    card("1", { activity: { state: "running", agentName: "Builder" } }),
    card("2", { activity: { state: "queued" } }),
    card("3"),
    card("4", { active: true }),
  ];
  assert.deepEqual(workingCards(cards).map((item) => item.id), ["1", "2", "4"]);
});
