import assert from "node:assert/strict";
import { test } from "node:test";
import { assignArgs, listIssues, searchArgs } from "./issues.ts";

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
