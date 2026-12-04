import assert from "node:assert/strict";
import { test } from "node:test";
import { assignArgs, groupInbox, inboxActionArgs, listIssues, searchArgs } from "./issues.ts";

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
  assert.deepEqual(searchArgs("-h renovate"), ["issue", "search", "--include-closed", "--limit", "20", "--output", "json", "--", "-h renovate"]);
});

test("groups the inbox to one entry per ticket, newest notification first", () => {
  const inbox = groupInbox([
    { id: "n1", issue_id: "a", created_at: "2026-12-04T01:00:00Z", actor_type: "agent", actor: "agent:Bot", summary: "old" },
    { id: "n2", issue_id: "b", created_at: "2026-12-04T03:00:00Z", actor_type: "agent", actor: "agent:Bot", summary: "newest" },
    { id: "n3", issue_id: "a", created_at: "2026-12-04T02:00:00Z", actor_type: "member", actor: "member:Sam", summary: "newer on a" },
    { id: "n4", issue_id: null, created_at: "2026-12-04T04:00:00Z", actor_type: "agent", actor: null, summary: "no ticket" },
  ]);
  assert.deepEqual(inbox.map((entry) => [entry.issueId, entry.notificationId, entry.from, entry.summary]), [
    ["b", "n2", "Bot", "newest"],
    ["a", "n3", "Sam", "newer on a"],
  ]);
});

test("inbox actions map to Multica's own read, archive, and snooze", () => {
  assert.deepEqual(inboxActionArgs("issue-1", "n1", "read", null), ["inbox", "read", "--issue", "issue-1"]);
  assert.deepEqual(inboxActionArgs("issue-1", "n1", "done", null), ["inbox", "archive", "n1"]);
  assert.deepEqual(inboxActionArgs("issue-1", "n1", "snooze", "tomorrow"), ["inbox", "snooze", "n1", "--until", "tomorrow"]);
  assert.throws(() => inboxActionArgs("issue-1", "n1", "snooze", null), /needs a time/);
});
