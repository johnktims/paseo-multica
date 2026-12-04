import assert from "node:assert/strict";
import { test } from "node:test";
import { summarizeRuns } from "./agents.ts";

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
