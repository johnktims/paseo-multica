import assert from "node:assert/strict";
import { test } from "node:test";
import { activeIssueIds, summarizeRuns, usableAgents } from "./agents.ts";

const run = (id: string, status: string, createdAt: string) => ({ id, status, created_at: createdAt });

test("lists every active run and marks the agent working", () => {
  const summary = summarizeRuns([
    run("a", "running", "2026-12-03T03:00:00Z"),
    run("b", "queued", "2026-12-03T02:00:00Z"),
    run("c", "completed", "2026-12-03T01:00:00Z"),
  ]);
  assert.equal(summary.working, true);
  assert.deepEqual(summary.activeRuns.map((r) => r.id), ["a", "b"]);
  assert.equal(summary.lastRun?.id, "c");
});

test("idle agent shows its latest finished run", () => {
  const summary = summarizeRuns([
    run("old", "completed", "2026-12-01T00:00:00Z"),
    run("new", "failed", "2026-12-02T00:00:00Z"),
  ]);
  assert.equal(summary.working, false);
  assert.deepEqual(summary.activeRuns, []);
  assert.equal(summary.lastRun?.id, "new");
});

test("usable agents are your own plus shared agents that target you or the whole workspace", () => {
  const me = "me";
  const agent = (id: string, owner: string, mode: string, targets: { target_type: string; target_id: string }[] = []) => ({
    id,
    name: id,
    owner_id: owner,
    permission_mode: mode,
    invocation_targets: targets,
  });
  const usable = usableAgents(
    [
      agent("mine", me, "private"),
      agent("someone-private", "other", "private"),
      agent("shared-with-me", "other", "public_to", [{ target_type: "member", target_id: me }]),
      agent("shared-with-workspace", "other", "public_to", [{ target_type: "workspace", target_id: "ws" }]),
      agent("shared-with-someone-else", "other", "public_to", [{ target_type: "member", target_id: "third" }]),
    ],
    me,
  );
  assert.deepEqual(usable.map((a) => a.id), ["mine", "shared-with-me", "shared-with-workspace"]);
});

test("active issue ids come from queued, dispatched and running runs only", () => {
  const withIssue = (id: string, status: string, issue: string | null) => ({ ...run(id, status, "2026-12-03T00:00:00Z"), issue_id: issue });
  const ids = activeIssueIds([
    withIssue("a", "running", "i1"),
    withIssue("b", "queued", "i2"),
    withIssue("c", "dispatched", "i3"),
    withIssue("d", "completed", "i4"),
    withIssue("e", "failed", "i1"),
    withIssue("f", "running", null),
  ]);
  assert.deepEqual([...ids].sort(), ["i1", "i2", "i3"]);
});
