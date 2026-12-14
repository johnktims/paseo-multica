import assert from "node:assert/strict";
import { test } from "node:test";
import { ALL_PUSH_KINDS, DEFAULT_PUSH_KINDS, migratePushSettings } from "../../shared/contracts.ts";
import { MAX_PUSHES_PER_TICK, newUnread, planPushes, pushKind, pushMessage, summaryMessage, type PushPlan } from "./push.ts";

const DEFAULTS = { onlyNeedsMe: true, enabled: true, kinds: DEFAULT_PUSH_KINDS };
const EVERYTHING = { onlyNeedsMe: true, enabled: true, kinds: ALL_PUSH_KINDS };
const OFF = { onlyNeedsMe: true, enabled: false, kinds: ALL_PUSH_KINDS };

const ids = (plan: PushPlan) => (plan.kind === "none" ? [] : plan.notifications.map((n) => n.id));

const T0 = Date.parse("2026-12-07T12:00:00Z");
const at = (secondsAfter: number) => new Date(T0 + secondsAfter * 1000).toISOString();

function item(id: string, issue: string, change: Record<string, unknown> = {}) {
  return {
    id,
    issue_id: issue,
    issue_identifier: `LUM-${issue}`,
    type: "new_comment",
    created_at: at(5),
    actor_type: "agent",
    actor: "agent:Reviewer",
    summary: "Pushed a fix for the coupon.",
    read: false,
    severity: "info",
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

test("each notification maps to one push kind", () => {
  const kinds = [
    item("a", "1", { type: "mentioned", actor_type: "member", actor: "member:Sam" }),
    item("b", "1"),
    item("c", "1", { actor_type: "member", actor: "member:Sam" }),
    item("d", "1", { type: "issue_assigned", actor_type: "member" }),
    item("e", "1", { type: "task_failed" }),
    item("f", "1", { type: "status_changed" }),
    item("g", "1", { type: "reaction_added" }),
    item("h", "1", { type: null }),
    item("i", "1", { type: "comment" }),
    item("j", "1", { type: "assigned" }),
  ].map(pushKind);
  assert.deepEqual(kinds, [
    "mentioned",
    "agent_comment",
    "member_comment",
    "issue_assigned",
    "task_failed",
    "status_changed",
    "other",
    "other",
    "agent_comment",
    "issue_assigned",
  ]);
});

test("defaults push mentions, agent replies, assignments and failed runs, whatever the severity", () => {
  const fresh = [
    item("mention", "1", { type: "mentioned", actor_type: "member", actor: "member:Sam", created_at: at(1) }),
    item("reply", "2", { created_at: at(2) }),
    item("assign", "3", { type: "issue_assigned", actor_type: "member", actor: "member:Sam", created_at: at(3) }),
    item("person", "4", { actor_type: "member", actor: "member:Priya", created_at: at(4) }),
    item("status", "5", { type: "status_changed", created_at: at(5) }),
    item("reaction", "6", { type: "reaction_added", created_at: at(6) }),
  ];
  assert.deepEqual(ids(planPushes(fresh, DEFAULTS)), ["mention", "reply", "assign"]);
  assert.deepEqual(ids(planPushes([item("fail", "7", { type: "task_failed", severity: "action_required" })], DEFAULTS)), ["fail"]);
  assert.deepEqual(planPushes([item("person", "4", { actor_type: "member" })], DEFAULTS), { kind: "none" });
});

test("only the kinds switched on are pushed; everything pushes all, off pushes nothing", () => {
  const fresh = [item("a", "1", { type: "status_changed" }), item("b", "2", { type: "reaction_added" })];
  assert.deepEqual(ids(planPushes(fresh, { onlyNeedsMe: true, enabled: true, kinds: ["status_changed"] })), ["a"]);
  assert.deepEqual(ids(planPushes(fresh, EVERYTHING)), ["a", "b"]);
  assert.deepEqual(planPushes(fresh, OFF), { kind: "none" });
});

test("a ticket's push comes from its newest wanted notification", () => {
  const fresh = [item("reply", "1", { created_at: at(1) }), item("status", "1", { type: "status_changed", created_at: at(9) })];
  assert.deepEqual(ids(planPushes(fresh, DEFAULTS)), ["reply"]);
});

test("version 1 settings migrate: action required to the defaults, all to everything, off to off", () => {
  assert.deepEqual(migratePushSettings({ mode: "action_required" }, 1), DEFAULTS);
  assert.deepEqual(migratePushSettings({ mode: "all" }, 1), EVERYTHING);
  assert.deepEqual(migratePushSettings({ mode: "off" }, 1), { onlyNeedsMe: true, enabled: false, kinds: DEFAULT_PUSH_KINDS });
  assert.deepEqual(migratePushSettings(null, 1), DEFAULTS);
});

test("version 2 settings keep their choices and gain the local connections' agents waiting on you", () => {
  assert.deepEqual(migratePushSettings({ enabled: true, kinds: ["mentioned"] }, 2), { onlyNeedsMe: true, enabled: true, kinds: ["mentioned", "agent_waiting"] });
  assert.deepEqual(migratePushSettings({ enabled: false, kinds: [] }, 2), { onlyNeedsMe: true, enabled: false, kinds: ["agent_waiting"] });
  assert.ok(DEFAULT_PUSH_KINDS.includes("agent_waiting"));
});

test("one push per ticket, from its newest notification, oldest ticket first", () => {
  const fresh = [item("late", "2", { created_at: at(9) }), item("first", "1", { created_at: at(3) }), item("second", "1", { created_at: at(7) })];
  const plan = planPushes(fresh, EVERYTHING);
  assert.deepEqual(ids(plan), ["second", "late"]);
});

test("a burst becomes one summary push", () => {
  const fresh = Array.from({ length: MAX_PUSHES_PER_TICK + 1 }, (_, i) => item(`n${i}`, String(i), { created_at: at(i) }));
  const plan = planPushes(fresh, EVERYTHING);
  assert.equal(plan.kind, "summary");
  const message = summaryMessage(plan.kind === "summary" ? plan.notifications : []);
  assert.equal(message.title, "4 new items in your Multica inbox");
  assert.equal(message.body, "LUM-0, LUM-1, LUM-2, LUM-3");
  assert.equal(message.key, "inbox-summary:n3");
  assert.deepEqual(message.open, { type: "screen", screenId: "issue", params: { issueId: "3", scope: "all", connection: "default", latest: "n3" } });
});

test("the message names the ticket and who acted, and opens the ticket screen", () => {
  const message = pushMessage(item("n3", "3"), { identifier: "LUM-3", title: "Split the checkout form" });
  assert.deepEqual(message, {
    title: "LUM-3 · Reviewer replied",
    body: "Split the checkout form\nPushed a fix for the coupon.",
    key: "n3",
    open: { type: "screen", screenId: "issue", params: { issueId: "3", scope: "all", connection: "default", latest: "n3" } },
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

test("titles read like the inbox for real notification types", () => {
  const title = (change: Record<string, unknown>) => pushMessage(item("n", "3", change), { identifier: "LUM-3", title: "T" }).title;
  assert.equal(title({}), "LUM-3 · Reviewer replied");
  assert.equal(title({ type: "mentioned", actor_type: "member", actor: "member:Sam Okafor" }), "LUM-3 · Sam Okafor mentioned you");
  assert.equal(title({ type: "issue_assigned", actor_type: "member", actor: "member:Sam Okafor" }), "LUM-3 · Sam Okafor assigned it to you");
  assert.equal(title({ type: "task_failed" }), "LUM-3 · Reviewer's run failed");
});

test("Only what needs me defaults on for saved switches and filters before grouping pushes", () => {
  assert.deepEqual(migratePushSettings({ kinds: "broken" }, 3), DEFAULTS);
  assert.deepEqual(migratePushSettings({ enabled: true, kinds: ["mentioned"] }, 3), { enabled: true, kinds: ["mentioned"], onlyNeedsMe: true });
  const items = [item("asked", "1"), item("finished", "2")];
  const facts = (row: { id: string }) => ({ status: "todo", end: row.id === "asked" ? "Ship it?" : "Shipped." });
  assert.deepEqual(ids(planPushes(items, DEFAULTS, facts)), ["asked"]);
  assert.deepEqual(ids(planPushes(items, { ...DEFAULTS, onlyNeedsMe: false }, facts)), ["asked", "finished"]);
  assert.deepEqual(ids(planPushes(items, { ...DEFAULTS, kinds: [] }, facts)), []);
  assert.deepEqual(ids(planPushes(items, DEFAULTS, () => ({ status: "todo" }))), ["asked", "finished"]);
  assert.deepEqual(ids(planPushes(items, DEFAULTS, () => ({ end: "Done." }))), ["asked", "finished"]);
});
