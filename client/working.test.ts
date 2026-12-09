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

test("waiting on you (issue #96): first in the Working list, counted on the rail, its own words", async () => {
  const { activityPhrase, activityRank, activityText, isBusy, isWaiting, isWorking } = await import("./activity.ts");
  const { waitingFirst, waitingCount, workingChipText, workingCount, applyView } = await import("./views.ts");
  const cards = [
    card("1", { activity: { state: "running", agentName: "Builder" } }),
    card("2", { activity: { state: "queued" } }),
    card("3", { activity: { state: "waiting", agentName: "Fake agent" } }),
    card("4", { active: true }),
    card("5", { activity: { state: "waiting", agentName: "Reviewer" } }),
  ];
  // Newest first within each group; waiting ones lead.
  assert.deepEqual(waitingFirst(workingCards(cards), (item) => item).map((item) => item.id), ["3", "5", "1", "2", "4"]);
  assert.deepEqual(cards.map((item) => [isWorking(item), isWaiting(item), isBusy(item)]), [
    [true, false, true],
    [false, false, false],
    [false, true, true],
    [true, false, true],
    [false, true, true],
  ]);
  assert.equal(workingCount(cards), 2);
  assert.equal(waitingCount(cards), 2);
  assert.equal(workingChipText(2, 0), "2 working");
  assert.equal(workingChipText(2, 1), "1 waiting · 2 working");
  assert.equal(workingChipText(0, 1), "1 waiting");
  // The board's Working view keeps running and waiting tickets.
  assert.deepEqual(applyView(cards, "working", { userId: "u", agentIds: [] }).map((item) => item.id), ["1", "3", "4", "5"]);
  assert.equal(activityText("waiting"), "Waiting on you");
  assert.equal(activityText("running"), "Working");
  assert.equal(activityText("queued"), "Queued");
  assert.equal(activityPhrase("waiting", "Fake agent"), "Fake agent is waiting on you");
  assert.equal(activityPhrase("running", "Builder"), "Builder is working");
  assert.deepEqual(["queued", "running", "waiting", undefined].map((state) => activityRank(state as never)), [2, 1, 0, 3]);
});
