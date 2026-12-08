import assert from "node:assert/strict";
import { test } from "node:test";
import type { ActivityEvent, RunEntry, Thread } from "../shared/contracts.ts";
import { buildTimeline, formatElapsed, formatTokens, runDuration, runRowModel, timeAgo, workingLabel } from "./ticket-timeline.ts";

const at = (minute: number) => new Date(Date.UTC(2026, 0, 1, 12, minute)).toISOString();

function event(id: string, minute: number): ActivityEvent {
  return { id, action: "status_changed", actorName: "Ada", actorIsAgent: false, at: at(minute), text: "changed status" };
}

function thread(id: string, minute: number): Thread {
  const comment = { id, authorName: "Ada", authorIsAgent: false, content: "hi", createdAt: at(minute) };
  return { root: comment, replies: [] };
}

function run(id: string, status: string, minute: number, extra: Partial<RunEntry> = {}): RunEntry {
  return { id, agentName: "Builder", status, trigger: "Initial run", createdAt: at(minute), startedAt: at(minute), completedAt: null, tokens: null, latestStep: null, ...extra };
}

test("timeline merges by time and collapses older event groups, keeping the newest open", () => {
  const items = buildTimeline(
    [thread("c1", 10), thread("c2", 30)],
    [event("e1", 1), event("e2", 2), event("e3", 3), event("e4", 20), event("e5", 40)],
    [run("r1", "completed", 15, { completedAt: at(25) }), run("r2", "running", 50)],
  );
  assert.deepEqual(
    items.map((item) => (item.kind === "lines" ? `lines:${item.lines.map((line) => line.id).join(",")}:${item.collapsed ? "closed" : "open"}` : `${item.kind}:${item.id}`)),
    ["lines:e1,e2,e3:closed", "thread:c1", "lines:e4,r1:closed", "thread:c2", "lines:e5:open", "live:r2"],
  );
});

test("a single event is never collapsed, and the last group is open even when long", () => {
  const items = buildTimeline([thread("c1", 10)], [event("e1", 1), event("e2", 20), event("e3", 21)], []);
  assert.deepEqual(
    items.map((item) => (item.kind === "lines" ? item.collapsed : item.kind)),
    [false, "thread", false],
  );
});

test("queued runs are live rows; finished runs sit at their end time", () => {
  const items = buildTimeline([], [], [run("q", "queued", 5, { startedAt: null }), run("done", "failed", 1, { completedAt: at(8) })]);
  assert.deepEqual(items.map((item) => item.kind), ["live", "lines"]);
});

test("elapsed time", () => {
  assert.equal(formatElapsed(35_000), "35s");
  assert.equal(formatElapsed(130_000), "2m 10s");
  assert.equal(formatElapsed(3_900_000), "1h 5m");
  assert.equal(formatElapsed(-5), "0s");
});

test("run row model ticks from the start time and falls back to a status line", () => {
  const start = Date.parse(at(0));
  assert.deepEqual(runRowModel(run("r", "running", 0, { latestStep: "npm test" }), start + 75_000), { state: "running", elapsed: "1m 15s", step: "npm test" });
  assert.equal(runRowModel(run("r", "running", 0), start).step, "Working…");
  assert.deepEqual(runRowModel(run("q", "queued", 0, { startedAt: null }), start), { state: "queued", elapsed: null, step: "Queued" });
});

test("header chip names one agent or counts several", () => {
  assert.equal(workingLabel([run("a", "completed", 0)]), null);
  assert.equal(workingLabel([run("a", "running", 0), run("b", "queued", 0, { agentName: "Reviewer" })]), "Builder is working");
  assert.equal(workingLabel([run("a", "running", 0), run("b", "dispatched", 0, { agentName: "Reviewer" })]), "2 agents working");
  assert.equal(workingLabel([run("a", "queued", 0)]), "Builder is queued");
});

test("durations, tokens and relative times", () => {
  assert.equal(runDuration(run("r", "completed", 0, { completedAt: at(2) })), "2m 0s");
  assert.equal(runDuration(run("r", "queued", 0, { startedAt: null })), null);
  assert.equal(formatTokens(950), "950 tokens");
  assert.equal(formatTokens(51_300), "51k tokens");
  assert.equal(formatTokens(1_500), "1.5k tokens");
  const now = Date.parse(at(0));
  assert.equal(timeAgo(at(0), now + 10_000), "just now");
  assert.equal(timeAgo(at(0), now + 5 * 60_000), "5m ago");
  assert.equal(timeAgo(at(0), now + 3 * 3_600_000), "3h ago");
});
