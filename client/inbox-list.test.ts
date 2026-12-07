import assert from "node:assert/strict";
import { test } from "node:test";
import type { InboxListEntry } from "../shared/contracts.ts";
import { actionText, afterAction, toRows, unreadCount } from "./inbox-list.ts";

const entry = (id: string, at: string, over: Partial<InboxListEntry> = {}): InboxListEntry => ({
  card: {
    id,
    identifier: `LUM-${id}`,
    title: `Title ${id}`,
    statusCategory: "todo",
    statusName: "Todo",
    statusKey: "todo",
    priority: "none",
    assigneeName: null,
    assigneeId: null,
    assigneeType: null,
    creatorId: null,
    blockedCount: 0,
    projectId: null,
    lastActivityAt: null,
  },
  notificationId: `n${id}`,
  at,
  from: "Ada",
  fromAgent: false,
  summary: "",
  kind: "comment",
  read: false,
  actionRequired: false,
  ...over,
});

const NOW = Date.parse("2026-12-04T12:00:00Z");

test("rows are newest first, one per ticket, with read state and severity", () => {
  const rows = toRows(
    [
      entry("1", "2026-12-04T10:00:00Z", { read: true }),
      entry("2", "2026-12-04T11:30:00Z", { actionRequired: true }),
      entry("1", "2026-12-04T09:00:00Z"),
      entry("3", "2026-12-04T11:00:00Z"),
    ],
    NOW,
  );
  assert.deepEqual(rows.map((row) => row.issueId), ["2", "3", "1"]);
  assert.deepEqual(rows.map((row) => row.unread), [true, true, false]);
  assert.equal(rows[0]!.actionRequired, true);
  assert.equal(rows[0]!.age, "30m");
  assert.equal(rows[0]!.who, "Ada replied");
  assert.equal(unreadCount(rows), 2);
  assert.deepEqual(rows.map((row) => row.running), [false, false, false]);
  assert.equal(toRows([entry("9", "2026-12-04T10:00:00Z", { card: { ...entry("9", "").card, active: true } })], NOW)[0]!.running, true);
});

test("says what happened from the notification type", () => {
  assert.equal(actionText("Bo", "mentioned"), "Bo mentioned you");
  assert.equal(actionText("Bo", "status_changed"), "Bo changed the status");
  assert.equal(actionText("Bo", "something_new"), "Bo updated it");
});

test("actions update the list ahead of the server", () => {
  const list = [entry("1", "2026-12-04T10:00:00Z", { actionRequired: true }), entry("2", "2026-12-04T09:00:00Z")];
  assert.equal(afterAction(list, "1", "read")[0]!.read, true);
  assert.equal(afterAction(list, "1", "read")[0]!.actionRequired, false);
  assert.equal(afterAction(afterAction(list, "1", "read"), "1", "unread")[0]!.read, false);
  assert.deepEqual(afterAction(list, "1", "remove").map((e) => e.card.id), ["2"]);
});
