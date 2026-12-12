import assert from "node:assert/strict";
import { test } from "node:test";
import { assignArgs, createArgs, duplicateRefusal, fromSnoozed, groupInbox, inboxActionArgs, inboxBulkArgs, inboxListArgs, listIssues, searchArgs, statusLabel, toCard, updateArgs, withSeverity } from "./issues.ts";

test("pages until has_more is false", async () => {
  const calls: string[][] = [];
  const page = (count: number, start: number) =>
    Array.from({ length: count }, (_, index) => ({ id: `i${start + index}` }));
  const run = async (args: string[]) => {
    calls.push(args);
    return calls.length === 1 ? { issues: page(100, 0), has_more: true } : { issues: page(20, 100), has_more: false };
  };
  const issues = await listIssues(run, "p1");
  assert.equal(issues.length, 120);
  assert.deepEqual(calls[0], ["issue", "list", "--limit", "100", "--offset", "0", "--project", "p1"]);
  assert.deepEqual(calls[1], ["issue", "list", "--limit", "100", "--offset", "100", "--project", "p1"]);
});

test("assigns by agent id, or unassigns when no agent is given", () => {
  assert.deepEqual(assignArgs("ABC-1", "agent-uuid"), ["issue", "assign", "ABC-1", "--to-id", "agent-uuid"]);
  assert.deepEqual(assignArgs("ABC-1", null), ["issue", "assign", "ABC-1", "--unassign"]);
});

test("search passes the query after -- so it can never be read as a flag", () => {
  assert.deepEqual(searchArgs("-h renovate"), ["issue", "search", "--include-closed", "--limit", "20", "--", "-h renovate"]);
  assert.deepEqual(searchArgs("LUM-12", { includeClosed: false, limit: 10 }), ["issue", "search", "--limit", "10", "--", "LUM-12"]);
  // The limit stays within what the plugin asks for, whatever reaches the server.
  assert.deepEqual(searchArgs("x", { limit: 500 }).slice(2, 5), ["--include-closed", "--limit", "50"]);
  assert.deepEqual(searchArgs("x", { limit: 0 }).slice(3, 5), ["--limit", "1"]);
});

test("groups the inbox to one entry per ticket, newest notification first", () => {
  const inbox = groupInbox([
    { id: "n1", issue_id: "a", created_at: "2026-12-04T01:00:00Z", actor_type: "agent", actor: "agent:Bot", summary: "old" },
    { id: "n2", issue_id: "b", created_at: "2026-12-04T03:00:00Z", actor_type: "agent", actor: "agent:Bot", summary: "newest" },
    { id: "n3", issue_id: "a", created_at: "2026-12-04T02:00:00Z", actor_type: "member", actor: "member:Sam", summary: "newer on a" },
    { id: "n4", issue_id: null, created_at: "2026-12-04T04:00:00Z", actor_type: "agent", actor: null, summary: "no ticket", title: "Quick create failed" },
    { id: "n5", issue_id: null, created_at: "2026-12-04T00:00:00Z", actor_type: "agent", actor: null, summary: "another" },
  ]);
  // A notification on no ticket (issue #157) is a row of its own, keyed by its own id.
  assert.deepEqual(inbox.map((entry) => [entry.issueId, entry.notificationId, entry.actorName, entry.summary]), [
    ["notice-n4", "n4", "Agent", "no ticket"],
    ["b", "n2", "Bot", "newest"],
    ["a", "n3", "Sam", "newer on a"],
    ["notice-n5", "n5", "Agent", "another"],
  ]);
  assert.equal(inbox[0]!.ticketless?.title, "Quick create failed");
});

test("inbox actions map to Multica's own read, archive, and snooze", () => {
  assert.deepEqual(inboxActionArgs("issue-1", "n1", "read", null), ["inbox", "read", "--issue", "issue-1"]);
  assert.deepEqual(inboxActionArgs("issue-1", "n1", "done", null), ["inbox", "archive", "n1"]);
  assert.deepEqual(inboxActionArgs("issue-1", "n1", "snooze", "1d"), ["inbox", "snooze", "n1", "--until", "1d"]);
  assert.throws(() => inboxActionArgs("issue-1", "n1", "snooze", null), /needs a time/);
  // A time worked out on the device (issue #151): RFC 3339 in UTC, to the second, as the CLI takes it.
  assert.deepEqual(inboxActionArgs("issue-1", "n1", "snooze", "2026-12-13T09:00:00-07:00"), ["inbox", "snooze", "n1", "--until", "2026-12-13T16:00:00Z"]);
  assert.deepEqual(inboxActionArgs("issue-1", "n1", "snooze", "2026-12-13T16:00:00.000Z"), ["inbox", "snooze", "n1", "--until", "2026-12-13T16:00:00Z"]);
  assert.throws(() => inboxActionArgs("issue-1", "n1", "snooze", "--all"), /Can't snooze until/);
  // A notification on no ticket reads by its own id and can't be snoozed, as in Multica.
  assert.deepEqual(inboxActionArgs("notice-n4", "n4", "read", null), ["inbox", "read", "n4"]);
  assert.deepEqual(inboxActionArgs("notice-n4", "n4", "done", null), ["inbox", "archive", "n4"]);
  assert.throws(() => inboxActionArgs("notice-n4", "n4", "snooze", "1d"), /on a ticket can be snoozed/);
});

test("field edits never start an agent run, and an empty value clears the field", () => {
  assert.deepEqual(updateArgs("ABC-1", { kind: "priority", value: "high" }), ["issue", "update", "ABC-1", "--no-start", "--priority=high"]);
  assert.deepEqual(updateArgs("ABC-1", { kind: "dueDate", value: "2026-12-10" }), ["issue", "update", "ABC-1", "--no-start", "--due-date=2026-12-10"]);
  assert.deepEqual(updateArgs("ABC-1", { kind: "dueDate", value: null }), ["issue", "update", "ABC-1", "--no-start", "--due-date="]);
  assert.deepEqual(updateArgs("ABC-1", { kind: "startDate", value: null }), ["issue", "update", "ABC-1", "--no-start", "--start-date="]);
  assert.deepEqual(updateArgs("ABC-1", { kind: "parent", parentId: null }), ["issue", "update", "ABC-1", "--no-start", "--parent="]);
  assert.deepEqual(updateArgs("ABC-1", { kind: "project", projectId: "p1" }), ["issue", "update", "ABC-1", "--no-start", "--project=p1"]);
  assert.deepEqual(updateArgs("ABC-1", { kind: "addBlocker", issueId: "ABC-2" }), ["issue", "update", "ABC-1", "--no-start", "--blocked-by=ABC-2"]);
  assert.deepEqual(updateArgs("ABC-1", { kind: "removeBlocker", issueId: "ABC-2" }), ["issue", "update", "ABC-1", "--no-start", "--remove-blocked-by=ABC-2"]);
});

test("labels are attached and removed by id", () => {
  assert.deepEqual(updateArgs("ABC-1", { kind: "addLabel", labelId: "l1" }), ["issue", "label", "add", "ABC-1", "l1"]);
  assert.deepEqual(updateArgs("ABC-1", { kind: "removeLabel", labelId: "l1" }), ["issue", "label", "remove", "ABC-1", "l1"]);
});

test("inbox list covers read items and the snoozed and archived filters", () => {
  assert.deepEqual(inboxListArgs("inbox"), ["inbox", "list"]);
  assert.deepEqual(inboxListArgs("snoozed"), ["inbox", "list", "--snoozed"]);
  assert.deepEqual(inboxListArgs("archived"), ["inbox", "list", "--archived"]);
  assert.deepEqual(inboxActionArgs("i", "n1", "unread", null), ["inbox", "unread", "n1"]);
  assert.deepEqual(inboxActionArgs("i", "n1", "unarchive", null), ["inbox", "unarchive", "n1"]);
  assert.deepEqual(inboxActionArgs("i", "n1", "unsnooze", null), ["inbox", "unsnooze", "n1"]);
});

test("a ticket is unread while any notification is; the newest one supplies the actor", () => {
  const raw = (id: string, issue: string, at: string, read: boolean, actor = "member:Ada") => ({
    id, issue_id: issue, issue_identifier: "LUM-1", created_at: at, actor_type: actor.split(":")[0]!, actor_id: `id-${actor}`, actor, summary: "", read, type: "comment",
  });
  const entries = groupInbox([
    raw("a", "i1", "2026-01-01T10:00:00Z", false),
    raw("b", "i1", "2026-01-01T11:00:00Z", true, "agent:Bot"),
    raw("c", "i2", "2026-01-01T09:00:00Z", true),
  ]);
  assert.deepEqual(entries.map((entry) => [entry.issueId, entry.notificationId, entry.read, entry.actorName, entry.actorKind, entry.actorId, entry.identifier]), [
    ["i1", "b", false, "Bot", "agent", "id-agent:Bot", "LUM-1"],
    ["i2", "c", true, "Ada", "member", "id-member:Ada", "LUM-1"],
  ]);
});

test("bulk inbox actions map to the CLI's own bulk flags", () => {
  assert.deepEqual(inboxBulkArgs("read_all"), ["inbox", "read", "--all", "--yes"]);
  assert.deepEqual(inboxBulkArgs("archive_read"), ["inbox", "archive", "--read", "--yes"]);
  assert.deepEqual(inboxBulkArgs("archive_completed"), ["inbox", "archive", "--completed", "--yes"]);
  assert.deepEqual(inboxBulkArgs("archive_all"), ["inbox", "archive", "--all", "--yes"]);
});

test("severity comes from the API rows, matched by notification id", () => {
  const rows = [{ id: "a", issue_id: "i1", created_at: "x", actor_type: null, actor: null, summary: null }, { id: "b", issue_id: "i2", created_at: "y", actor_type: null, actor: null, summary: null }];
  const joined = withSeverity(rows, [{ id: "a", severity: "action_required" }, { id: "z", severity: "info" }]);
  assert.deepEqual(joined.map((row) => row.severity), ["action_required", undefined]);
  assert.equal(withSeverity(rows, null), rows);
});

test("create passes the project, status, assignee and priority only when set", () => {
  assert.deepEqual(createArgs({ title: "T", projectId: null }), ["issue", "create", "--title=T"]);
  assert.deepEqual(createArgs({ title: "T", projectId: "p1", status: "in_review", assigneeId: "a1", priority: "high" }), [
    "issue", "create", "--title=T", "--project=p1", "--status=in_review", "--assignee-id=a1", "--priority=high",
  ]);
  assert.deepEqual(createArgs({ title: "T", projectId: null, assigneeId: null, priority: "none" }), ["issue", "create", "--title=T"]);
});

test("snoozed tickets (no time, type or actor in Multica's answer) become sortable rows", () => {
  const rows = fromSnoozed([
    { id: "n1", issue_id: "i1", issue_identifier: "LUM-1", snoozed_at: "2026-03-01T10:00:00Z", snoozed_until: "2026-03-01T11:00:00Z", updates: 0 },
    { id: "n2", issue_id: "i2", issue_identifier: "LUM-2", snoozed_at: "2026-03-01T12:00:00Z", snoozed_until: "2026-03-02T12:00:00Z", updates: 2 },
  ]);
  const entries = groupInbox(rows);
  assert.deepEqual(entries.map((entry) => [entry.identifier, entry.at, entry.actorName, entry.read, entry.kind]), [
    ["LUM-2", "2026-03-01T12:00:00Z", "You", false, "snoozed"],
    ["LUM-1", "2026-03-01T10:00:00Z", "You", true, "snoozed"],
  ]);
});

test("Multica's refusal of a second open ticket with the same title, said plainly", () => {
  const message = "multica issue create failed: Active duplicate issue exists: LUM-12 Retry the flaky upload (status: in_review). Set allow_duplicate=true or use --allow-duplicate to create another.";
  assert.equal(duplicateRefusal(message), "LUM-12 already has this title and is still open (in review). Change the title to create another.");
  assert.equal(duplicateRefusal("multica issue create failed: project not found"), null);
});

test("a status's name: the ticket's own, else the workspace's for its key, else the key in words (issue #153)", () => {
  const names = new Map([["in_review", "In Review"], ["todo", "Todo"]]);
  // Multica sends status_name "" for its built-in statuses.
  assert.equal(statusLabel({ status: "in_review", status_name: "" }, names), "In Review");
  assert.equal(statusLabel({ status: "spec_review", status_name: "Spec review" }, names), "Spec review");
  assert.equal(statusLabel({ status: "in_progress", status_name: "" }), "In progress");
  assert.equal(statusLabel({ status: "todo", status_name: null }, names), "Todo");
  const issue = { id: "i1", identifier: "ABC-1", title: "T", description: null, status: "in_review", status_name: "", status_category: "in_review", priority: "none", assignee_id: null, assignee_type: null, creator_id: null, blocked_count: 0, project_id: null, last_activity_at: null };
  assert.equal(toCard(issue, new Map(), null, undefined, undefined, names).statusName, "In Review");
  assert.equal(toCard(issue, new Map()).statusName, "In review");
});
