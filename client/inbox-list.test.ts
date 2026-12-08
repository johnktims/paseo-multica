import assert from "node:assert/strict";
import { test } from "node:test";
import type { InboxListEntry } from "../shared/contracts.ts";
import { emojiAvatar, previewText } from "../shared/inbox-text.ts";
import {
  afterAction,
  afterBulk,
  bulkNeedsConfirm,
  isHorizontalDrag,
  menuActions,
  nextAfter,
  rowKey,
  tagRows,
  relativeTime,
  rowPressHandlers,
  settleSwipe,
  swipeOffset,
  toRows,
  unreadCount,
} from "./inbox-list.ts";

const entry = (id: string, at: string, over: Partial<InboxListEntry> = {}): InboxListEntry => ({
  issueId: id,
  identifier: `LUM-${id}`,
  title: `Title ${id}`,
  notificationId: `n${id}`,
  commentId: null,
  at,
  read: false,
  kind: "comment",
  preview: "A reply",
  actor: { name: "Ada Lovelace", kind: "member", emoji: null },
  status: { name: "In Progress", category: "in_progress" },
  activity: null,
  ...over,
});

const NOW = Date.parse("2026-12-04T12:00:00Z");

const row = (id: string) => toRows([entry(id, "2026-12-04T10:00:00Z")], NOW)[0];

test("rows are newest first, one per ticket, and carry what the row shows", () => {
  const rows = toRows(
    [
      entry("1", "2026-12-04T10:00:00Z", { read: true }),
      entry("2", "2026-12-04T11:30:00Z", { actor: { name: "Builder", kind: "agent", emoji: "🛠️" }, activity: { state: "running", agentName: "Builder" } }),
      entry("1", "2026-12-04T09:00:00Z"),
      entry("3", "2026-12-04T11:00:00Z"),
    ],
    NOW,
  );
  assert.deepEqual(rows.map((row) => row.issueId), ["2", "3", "1"]);
  assert.deepEqual(rows.map((row) => row.unread), [true, true, false]);
  assert.equal(unreadCount(rows), 2);
  assert.equal(rows[0]!.age, "30m");
  assert.equal(rows[0]!.emoji, "🛠️");
  assert.equal(rows[0]!.activity?.state, "running");
  assert.equal(rows[1]!.actorInitials, "AL");
  assert.equal(rows[1]!.activity, null);
  assert.equal(rows[1]!.status?.category, "in_progress");
});

test("relative time reads just now, minutes, hours and days", () => {
  const ago = (ms: number) => new Date(NOW - ms).toISOString();
  assert.equal(relativeTime(ago(20_000), NOW), "just now");
  assert.equal(relativeTime(ago(-5_000), NOW), "just now");
  assert.equal(relativeTime(ago(5 * 60_000), NOW), "5m");
  assert.equal(relativeTime(ago(3 * 3_600_000 + 1000), NOW), "3h");
  assert.equal(relativeTime(ago(23 * 3_600_000), NOW), "23h");
  assert.equal(relativeTime(ago(2 * 86_400_000 + 1000), NOW), "2d");
});

test("line 2 is the comment for comments, otherwise a phrase for the type", () => {
  assert.equal(previewText("comment", "  Pushing a fix\n\nnow  "), "Pushing a fix now");
  assert.equal(previewText("comment", ""), "Commented");
  assert.equal(previewText("mentioned", "Can you look?"), "Mentioned");
  assert.equal(previewText("assigned", ""), "Assigned to you");
  assert.equal(previewText("issue_assigned", ""), "Assigned to you");
  assert.equal(previewText("new_comment", "Hi"), "Hi");
  assert.equal(previewText("status_changed", "Set status to In Review"), "Set status to In Review");
  assert.equal(previewText("status_changed", ""), "Changed the status");
  assert.equal(previewText("task_failed", "boom"), "Run failed");
  assert.equal(previewText("some_new_type", ""), "Some new type");
  assert.equal(previewText("some_new_type", "It did a thing"), "It did a thing");
});

test("an agent's avatar is the emoji it stores", () => {
  assert.equal(emojiAvatar("emoji:🚀"), "🚀");
  assert.equal(emojiAvatar("https://example.com/a.png"), null);
  assert.equal(emojiAvatar(null), null);
});

test("an action updates the list before the server answers", () => {
  const list = [entry("1", "2026-12-04T10:00:00Z"), entry("2", "2026-12-04T09:00:00Z", { read: true })];
  assert.deepEqual(afterAction(list, "1", "read").map((item) => item.read), [true, true]);
  assert.deepEqual(afterAction(list, "2", "unread").map((item) => item.read), [false, false]);
  assert.deepEqual(afterAction(list, "1", "remove").map((item) => item.issueId), ["2"]);
});

test("bulk actions leave what the CLI would leave", () => {
  const list = [
    entry("1", "2026-12-04T10:00:00Z"),
    entry("2", "2026-12-04T09:00:00Z", { read: true }),
    entry("3", "2026-12-04T08:00:00Z", { read: true, status: { name: "Done", category: "done" } }),
    entry("4", "2026-12-04T07:00:00Z", { status: { name: "Cancelled", category: "cancelled" } }),
  ];
  assert.deepEqual(afterBulk(list, "read_all").map((item) => item.read), [true, true, true, true]);
  assert.deepEqual(afterBulk(list, "archive_read").map((item) => item.issueId), ["1", "4"]);
  assert.deepEqual(afterBulk(list, "archive_completed").map((item) => item.issueId), ["1", "2"]);
  assert.deepEqual(afterBulk(list, "archive_all"), []);
  assert.equal(bulkNeedsConfirm("archive_all"), true);
  assert.equal(bulkNeedsConfirm("archive_read"), false);
});

test("after archiving the open ticket, the next row opens; the last falls back to the one before", () => {
  const rows = [{ issueId: "a" }, { issueId: "b" }, { issueId: "c" }];
  assert.equal(nextAfter(rows, "a")?.issueId, "b");
  assert.equal(nextAfter(rows, "b")?.issueId, "c");
  assert.equal(nextAfter(rows, "c")?.issueId, "b");
  assert.equal(nextAfter([{ issueId: "a" }], "a"), null);
  assert.equal(nextAfter(rows, "zzz"), null);
});

test("in a merged inbox the next row may be on another host; the same ticket id on two hosts stays apart", () => {
  const rows = [...tagRows("srv_a", [row("1")]), ...tagRows("srv_b", [row("1"), row("2")])];
  assert.deepEqual(rows.map((item) => item.key), ["srv_a:1", "srv_b:1", "srv_b:2"]);
  const next = nextAfter(rows, rowKey("srv_a", "1"), (item) => item.key);
  assert.equal(next?.hostId, "srv_b");
  assert.equal(next?.issueId, "1");
});

test("the row menu depends on the tab and read state", () => {
  assert.deepEqual(menuActions("inbox", true), ["read", "snooze", "archive"]);
  assert.deepEqual(menuActions("inbox", false), ["unread", "snooze", "archive"]);
  assert.deepEqual(menuActions("snoozed", true), ["unsnooze"]);
  assert.deepEqual(menuActions("archived", false), ["unarchive"]);
});

test("a swipe only reveals Archive; it never goes past it", () => {
  assert.equal(swipeOffset(0, -30), -30);
  assert.equal(swipeOffset(0, -200), -80);
  assert.equal(swipeOffset(0, 40), 0);
  assert.equal(swipeOffset(-80, 50), -30);
  assert.equal(settleSwipe(-50, 0), -80);
  assert.equal(settleSwipe(-20, 0), 0);
  assert.equal(settleSwipe(-20, -0.8), -80);
  assert.equal(settleSwipe(-70, 0.8), 0);
  assert.equal(isHorizontalDrag(-30, 4), true);
  assert.equal(isHorizontalDrag(-30, 30), false);
  assert.equal(isHorizontalDrag(3, 0), false);
});

test("a row's long press opens its menu, a tap opens the ticket, and a swipe is not a tap", () => {
  const calls: string[] = [];
  const handlers = (swiped: boolean, swipeOpen: boolean) =>
    rowPressHandlers({ swiped: () => swiped, swipeOpen, onOpen: () => calls.push("open"), onMenu: () => calls.push("menu"), onSwipeOpen: (open) => calls.push(`swipe ${open}`) });
  handlers(false, false).onLongPress();
  handlers(false, false).onPress();
  handlers(true, false).onPress();
  handlers(false, true).onPress();
  assert.deepEqual(calls, ["menu", "open", "swipe false"]);
});
