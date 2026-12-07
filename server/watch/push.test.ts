import assert from "node:assert/strict";
import { test } from "node:test";
import { MAX_PUSHES_PER_TICK, newUnread, planPushes, pushMessage, summaryMessage, type PushPlan } from "./push.ts";

const ids = (plan: PushPlan) => (plan.kind === "none" ? [] : plan.notifications.map((n) => n.id));

const T0 = Date.parse("2026-12-07T12:00:00Z");
const at = (secondsAfter: number) => new Date(T0 + secondsAfter * 1000).toISOString();

function item(id: string, issue: string, change: Record<string, unknown> = {}) {
  return {
    id,
    issue_id: issue,
    issue_identifier: `LUM-${issue}`,
    type: "comment",
    created_at: at(5),
    actor_type: "agent",
    actor: "agent:Reviewer",
    summary: "Pushed a fix for the coupon.",
    read: false,
    ...change,
  };
}

const previous = { notifications: [item("n1", "1", { created_at: at(-600) }), item("n2", "2", { read: true, created_at: at(-900) })], polledAt: T0 };

test("nothing on the first snapshot after a start", () => {
  assert.deepEqual(newUnread(null, { notifications: [item("n9", "9")], polledAt: T0 + 10_000 }), []);
});

test("only unread notifications that are new since the previous snapshot", () => {
  const next = {
    polledAt: T0 + 10_000,
    notifications: [
      ...previous.notifications,
      item("n3", "3"),
      item("n4", "4", { read: true }),
      item("n5", "5", { issue_id: null }),
      // Unarchived or unsnoozed: new to the list but old.
      item("n6", "6", { created_at: at(-86_400) }),
    ],
  };
  assert.deepEqual(newUnread(previous, next).map((n) => n.id), ["n3"]);
});

test("a notification that only turned unread again is not new", () => {
  const next = { polledAt: T0 + 10_000, notifications: previous.notifications.map((n) => ({ ...n, read: false })) };
  assert.deepEqual(newUnread(previous, next), []);
});

test("default mode pushes action required only; a missing severity is not action required", () => {
  const fresh = [item("a", "1", { severity: "action_required" }), item("b", "2", { severity: "info" }), item("c", "3", { severity: "attention" }), item("d", "4")];
  const plan = planPushes(fresh, "action_required");
  assert.equal(plan.kind, "each");
  assert.deepEqual(ids(plan), ["a"]);
  assert.deepEqual(planPushes([item("d", "4")], "action_required"), { kind: "none" });
});

test("every-item mode pushes everything, off pushes nothing", () => {
  const fresh = [item("a", "1", { severity: "action_required" }), item("b", "2")];
  const all = planPushes(fresh, "all");
  assert.deepEqual(ids(all), ["a", "b"]);
  assert.deepEqual(planPushes(fresh, "off"), { kind: "none" });
});

test("one push per ticket, from its newest notification, oldest ticket first", () => {
  const fresh = [item("late", "2", { created_at: at(9) }), item("first", "1", { created_at: at(3) }), item("second", "1", { created_at: at(7) })];
  const plan = planPushes(fresh, "all");
  assert.deepEqual(ids(plan), ["second", "late"]);
});

test("a burst becomes one summary push", () => {
  const fresh = Array.from({ length: MAX_PUSHES_PER_TICK + 1 }, (_, i) => item(`n${i}`, String(i), { created_at: at(i) }));
  const plan = planPushes(fresh, "all");
  assert.equal(plan.kind, "summary");
  const message = summaryMessage(plan.kind === "summary" ? plan.notifications : []);
  assert.equal(message.title, "4 new items in your Multica inbox");
  assert.equal(message.body, "LUM-0, LUM-1, LUM-2, LUM-3");
  assert.equal(message.key, "inbox-summary:n3");
  assert.deepEqual(message.open, { type: "screen", screenId: "issue", params: { issueId: "", scope: "inbox-list" } });
});

test("the message names the ticket and who acted, and opens the ticket screen", () => {
  const message = pushMessage(item("n3", "3"), { identifier: "LUM-3", title: "Split the checkout form" });
  assert.deepEqual(message, {
    title: "LUM-3 · Reviewer replied",
    body: "Split the checkout form\nPushed a fix for the coupon.",
    key: "n3",
    open: { type: "screen", screenId: "issue", params: { issueId: "3", scope: "all" } },
  });
});

test("the message keeps within Paseo's limits and has a body without a summary", () => {
  const long = pushMessage(item("n3", "3", { summary: "x".repeat(900), actor: `agent:${"A".repeat(300)}` }), null);
  assert.equal(long.title.length, 160);
  assert.ok(long.title.endsWith("…"));
  assert.equal(long.body.length, 500);
  const bare = pushMessage(item("n3", "3", { summary: null, issue_identifier: "" }), null);
  assert.equal(bare.title, "Multica · Reviewer replied");
  assert.equal(bare.body, "New inbox item");
});
