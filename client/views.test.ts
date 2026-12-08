import assert from "node:assert/strict";
import { test } from "node:test";
import type { IssueCard } from "../shared/contracts.ts";
import { activityOf, initials, isWorking } from "./activity.ts";
import { agentEmojiFor, applyView, busiestAgent, workingCount } from "./views.ts";

const me = { userId: "u-me", agentIds: ["a-mine"] };

const card = (id: string, extra: Partial<IssueCard> = {}): IssueCard => ({
  id,
  identifier: id,
  title: id,
  statusCategory: "todo",
  statusName: "Todo",
  statusKey: "todo",
  priority: "none",
  assigneeName: null,
  assigneeId: null,
  assigneeType: null,
  creatorId: "u-me",
  blockedCount: 0,
  projectId: null,
  lastActivityAt: null,
  ...extra,
});

const mineAgentRunning = card("1", { assigneeId: "a-mine", assigneeType: "agent", assigneeName: "Builder", activity: { state: "running", agentId: "a-mine", agentName: "Builder" } });
const meIdle = card("2", { assigneeId: "u-me", assigneeType: "member", assigneeName: "Alex" });
const otherQueued = card("3", { assigneeId: "a-other", assigneeType: "agent", assigneeName: "Helper", activity: { state: "queued", agentName: "Helper" } });
const otherLegacyActive = card("4", { assigneeId: "a-other", assigneeType: "agent", assigneeName: "Helper", active: true });
const unassigned = card("5");
const all = [mineAgentRunning, meIdle, otherQueued, otherLegacyActive, unassigned];

test("activity comes from the server, or from the old active flag as running by the assignee", () => {
  assert.deepEqual(activityOf(otherQueued), { state: "queued", agentName: "Helper" });
  assert.deepEqual(activityOf(otherLegacyActive), { state: "running", agentId: "a-other", agentName: "Helper" });
  assert.deepEqual(activityOf(card("x", { active: true, assigneeId: "u-me", assigneeType: "member" })), { state: "running" });
  assert.equal(activityOf(meIdle), null);
  assert.equal(activityOf(card("y", { active: false })), null);
  assert.equal(isWorking(otherQueued), false);
  assert.equal(isWorking(otherLegacyActive), true);
});

test("views: all keeps everything, my work is me and my agents, working is running tickets", () => {
  assert.deepEqual(applyView(all, "all", me).map((issue) => issue.id), ["1", "2", "3", "4", "5"]);
  assert.deepEqual(applyView(all, "mine", me).map((issue) => issue.id), ["1", "2"]);
  assert.deepEqual(applyView(all, "working", me).map((issue) => issue.id), ["1", "4"]);
  assert.equal(workingCount(all), 2);
  assert.equal(workingCount([meIdle, otherQueued]), 0);
});

test("the working chip shows the agent running the most tickets", () => {
  assert.equal(busiestAgent(all), "Builder");
  assert.equal(busiestAgent([...all, card("6", { activity: { state: "running", agentName: "Helper" } })]), "Helper");
  assert.equal(busiestAgent([meIdle]), undefined);
});

test("avatar initials", () => {
  assert.equal(initials("Builder"), "B");
  assert.equal(initials("Docs Bot"), "DB");
  assert.equal(initials("sam's helper"), "SH");
  assert.equal(initials("🤖 Robo"), "🤖");
  assert.equal(initials(""), "?");
  assert.equal(initials(null), "?");
});

test("the working chip shows the busiest agent's emoji when it has one", () => {
  const withEmoji = card("7", { activity: { state: "running", agentName: "Builder", agentEmoji: "🛠️" } });
  assert.equal(agentEmojiFor([withEmoji], "Builder"), "🛠️");
  assert.equal(agentEmojiFor([withEmoji], "Other"), undefined);
  assert.equal(agentEmojiFor([withEmoji], undefined), undefined);
});
