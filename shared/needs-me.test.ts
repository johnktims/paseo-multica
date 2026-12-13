import assert from "node:assert/strict";
import { test } from "node:test";
import type { InboxListEntry } from "./contracts.ts";
import { inboxPage, needsMe, sortRow, wholeEnd } from "./needs-me.ts";

test("only known routine kinds from agents go to Updates", () => {
  const facts = { agent: true, ticket: true, end: "Done." };
  const cases = {
    "Needs permission": ["permission_requested"],
    Failed: ["task_failed", "agent_failed", "pr_checks_failed", "quick_create_failed", "future_failed"],
    "Mentioned you": ["mentioned"],
    "Assigned to you": ["issue_assigned", "assigned"],
    "Review requested": ["review_requested", "pr_review"],
    "Asked you": ["agent_question"],
    Unsorted: ["agent_blocked", "quick_create_done", "future_kind", ""],
  };
  for (const [reason, kinds] of Object.entries(cases)) {
    for (const kind of kinds) assert.equal(needsMe({ ...facts, kind }), reason, kind);
  }
  for (const kind of ["new_comment", "comment", "reply", "comment_reply", "task_completed"]) {
    assert.equal(needsMe({ ...facts, kind, end: "Ready?**" }), "Asked you");
    assert.equal(needsMe({ ...facts, kind, end: undefined }), "Unsorted");
    assert.equal(needsMe({ ...facts, kind }), null);
    assert.equal(needsMe({ ...facts, kind, agent: false }), kind === "task_completed" ? "From a person" : "Replied");
  }
  for (const kind of ["agent_finished", "status_changed", "priority_changed", "due_date_changed", "start_date_changed", "assignee_changed", "reassigned", "unassigned", "reaction_added", "issue_created"]) {
    assert.equal(needsMe({ ...facts, kind }), null, kind);
    assert.equal(needsMe({ ...facts, kind, status: "blocked" }), "Blocked");
    assert.equal(needsMe({ ...facts, kind, agent: false }), "From a person");
  }
  assert.equal(needsMe({ ...facts, kind: "assignee_changed", assignedToMe: true }), "Assigned to you");
  assert.equal(needsMe({ ...facts, kind: "unknown", ticket: false }), "Notice");
  assert.equal(needsMe({ ...facts, kind: "quick_create_failed", ticket: false }), "Failed");
  assert.equal(wholeEnd("Truncated…  "), undefined);
});

const newest: InboxListEntry = {
  notificationId: "n2", issueId: "ticket", identifier: "ARC-1", title: "Build the chart", at: "2026-01-02", read: false,
  kind: "new_comment", preview: "Long reply…", end: "Done.", actor: { kind: "agent", name: "Builder", emoji: null },
  activity: null, commentId: "c2", status: null, otherUnread: [],
};

test("newest unread request wins over newer routine or read events", () => {
  const question = { ...newest, notificationId: "n1", at: "2026-01-01", end: "Publish?", commentId: "c1" };
  const row = { ...newest, otherUnread: [question, { ...question, kind: "mentioned" }] };
  assert.equal(sortRow(row).event.commentId, "c1");
  assert.equal(sortRow(row).reason, "Asked you");
  assert.equal(sortRow({ ...row, kind: "task_failed" }).reason, "Failed");
  assert.equal(sortRow({ ...row, newestRead: true, kind: "task_failed" }).reason, "Asked you");
  assert.equal(sortRow({ ...row, read: true }).reason, null);
  assert.equal(sortRow(newest).reason, null);
  assert.equal(sortRow({ ...newest, end: undefined }).reason, "Unsorted");
  assert.equal(sortRow({ ...newest, omittedUnread: true }).reason, "Unsorted");
  assert.equal(sortRow({ ...newest, status: { name: "Waiting", category: "blocked" } }).reason, "Blocked");
});

test("old hosts keep incomplete unread rows safe, except single local events", () => {
  const old = { ...newest, otherUnread: undefined, end: undefined };
  assert.equal(sortRow(old).reason, "Unsorted");
  assert.equal(sortRow({ ...old, preview: "Ship?" }).reason, "Asked you");
  assert.equal(sortRow({ ...old, preview: "Done." }).reason, "Unsorted");
  assert.equal(sortRow({ ...old, preview: "Done.", read: true }).reason, null);
  assert.equal(sortRow({ ...old, kind: "agent_finished" }).reason, null);
  assert.equal(sortRow({ ...old, kind: "agent_finished" }).older, false);
  assert.equal(sortRow({ ...old, kind: "agent_question" }).reason, "Asked you");
  assert.equal(sortRow({ ...old, kind: "task_completed", read: true }).reason, "Unsorted");
});

test("the cap favors unread rows while keeping the remaining order", () => {
  const rows = [true, false, true, false].map((read, i) => ({ read, i }));
  assert.deepEqual(inboxPage(rows, 3).map((r) => r.i), [0, 1, 3]);
  assert.deepEqual(inboxPage(rows, 1).map((r) => r.i), [1]);
});
