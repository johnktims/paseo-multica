import assert from "node:assert/strict";
import { test } from "node:test";
import { loadRuns, TASK_SNAPSHOT_PATH } from "./task-snapshot.ts";

const task = { id: "t1", status: "running", created_at: "2026-12-07T10:00:00Z", agent_id: "a1", issue_id: "i1" };

test("one snapshot request, no CLI calls", async () => {
  const calls: string[] = [];
  const result = await loadRuns(
    async (path) => (calls.push(`api ${path}`), [task]),
    async (args) => (calls.push(args.join(" ")), []),
    async () => (calls.push("agent list"), []),
  );
  assert.deepEqual(result, { runs: [task], source: "snapshot" });
  assert.deepEqual(calls, [`api ${TASK_SNAPSHOT_PATH}`]);
});

test("falls back to agent tasks per agent when the route fails or returns something else", async () => {
  for (const api of [async () => Promise.reject(new Error("HTTP 404")), async () => ({ error: "nope" })]) {
    const calls: string[] = [];
    const result = await loadRuns(
      api,
      async (args) => (calls.push(args.join(" ")), args[2] === "a1" ? [task] : []),
      async () => [{ id: "a1" }, { id: "a2" }],
    );
    assert.equal(result.source, "agents");
    assert.deepEqual(result.runs, [task]);
    assert.deepEqual(calls, ["agent tasks a1 --limit 20", "agent tasks a2 --limit 20"]);
  }
});

test("the fallback tags each run with its agent when the CLI leaves agent_id out", async () => {
  const { agent_id: _omit, ...bare } = task;
  const result = await loadRuns(
    async () => Promise.reject(new Error("HTTP 404")),
    async () => [bare],
    async () => [{ id: "a1" }],
  );
  assert.equal(result.runs[0]?.agent_id, "a1");
});
