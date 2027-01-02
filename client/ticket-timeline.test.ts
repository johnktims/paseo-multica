import assert from "node:assert/strict";
import { test } from "node:test";
import type { ActivityEvent, RunEntry, Thread } from "../shared/contracts.ts";
import { formatTime } from "./format.ts";
import { buildTimeline, commentRunHint, formatElapsed, formatTokens, runDetail, runDuration, runRowModel, runTime, waitingRunIds, workingLabel } from "./ticket-timeline.ts";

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
});

test("what Multica did with a comment, from the run it queued", () => {
  const run = (id: string, status: string, minute: number, trigger: string | null, agentName = "Builder"): RunEntry => ({
    id, agentName, status, trigger: "Comment", createdAt: at(minute), startedAt: status === "queued" ? null : at(minute), completedAt: null, tokens: null, latestStep: null, triggerCommentId: trigger,
  });
  const runs = [run("r1", "running", 1, null), run("r2", "queued", 2, "c1"), run("r3", "queued", 3, "c2"), run("r4", "queued", 4, "c9", "Reviewer")];
  assert.equal(commentRunHint("c1", runs), "Queued · Builder picks this up after the current run");
  assert.equal(commentRunHint("c2", runs), "Queued · Builder picks this up after 2 runs ahead of it");
  assert.equal(commentRunHint("c9", runs), "Queued · waiting for Reviewer");
  assert.equal(commentRunHint("c1", [run("r2", "running", 2, "c1")]), "Builder is working on this");
  assert.equal(commentRunHint("c1", [{ ...run("r2", "completed", 2, "c1") }]), null);
  assert.equal(commentRunHint("nothing", runs), null);
  // Same second: Multica's time-ordered ids decide.
  const tied = [run("01a-1", "running", 1, null), run("01a-3", "queued", 1, "late"), run("01a-2", "queued", 1, "early")];
  assert.equal(commentRunHint("early", tied), "Queued · Builder picks this up after the current run");
  assert.equal(commentRunHint("late", tied), "Queued · Builder picks this up after 2 runs ahead of it");
  // A local connection: comments waiting for an agent reach it together, as its next turn.
  assert.equal(commentRunHint("c1", runs, true), "Queued · Builder gets this after the current run, with 1 other waiting comment");
  assert.equal(commentRunHint("c2", runs, true), "Queued · Builder gets this after the current run, with 1 other waiting comment");
  assert.equal(commentRunHint("c1", [run("r1", "running", 1, null), run("r2", "queued", 2, "c1")], true), "Queued · Builder picks this up after the current run");
  assert.equal(commentRunHint("c1", [run("r1", "running", 1, null), run("r2", "queued", 2, "c1"), run("r3", "queued", 3, "c2"), run("r5", "queued", 5, "c3")], true), "Queued · Builder gets this after the current run, with 2 other waiting comments");
  assert.equal(commentRunHint("c9", runs, true), "Queued · waiting for Reviewer");
});

test("a run in flight sits in the thread of the comment that started it, not at the end", () => {
  const first: Thread = { ...thread("c1", 10), replies: [{ id: "c1r", authorName: "Ada", authorIsAgent: false, content: "and this", createdAt: at(60) }] };
  const items = buildTimeline(
    [first, thread("c2", 30)],
    [],
    [run("r1", "running", 61, { triggerCommentId: "c1r" }), run("r2", "queued", 62, { triggerCommentId: "gone" }), run("r3", "completed", 5, { triggerCommentId: "c1", completedAt: at(6) })],
  );
  assert.deepEqual(items.map((item) => `${item.kind}:${item.id}`), ["lines:lines-r3", "thread:c1", "thread:c2", "live:r2"]);
  const card = items[1];
  assert.ok(card?.kind === "thread");
  assert.deepEqual(card.live.map((entry) => entry.id), ["r1"]);
});

// Issue #157: an agent waiting on a permission (local connections) doesn't look like it is working:
// its run row is still, with no time ticking, and the line under its comment says it waits.
test("a run whose agent waits on you is still and says so", () => {
  const start = Date.parse(at(0));
  const going = run("r1", "running", 0, { triggerCommentId: "c1", latestStep: "rotate-keys.sh", agentName: "Fake agent" });
  const other = run("r2", "running", 0, { triggerCommentId: "c2", agentName: "Builder" });
  const queued = run("r3", "queued", 0, { triggerCommentId: "c3", agentName: "Fake agent", startedAt: null });
  const runs = [going, other, queued];
  const waiting = waitingRunIds(runs, { agentName: "Fake agent" });
  assert.deepEqual([...waiting], ["r1"]);
  assert.deepEqual(runRowModel(going, start + 41_000, waiting.has("r1")), { state: "waiting", elapsed: null, step: "Waiting for your permission" });
  assert.equal(runRowModel(other, start + 41_000, waiting.has("r2")).state, "running");
  assert.equal(commentRunHint("c1", runs, true, waiting), "Fake agent is waiting for your permission");
  assert.equal(commentRunHint("c2", runs, true, waiting), "Builder is working on this");
  assert.equal(commentRunHint("c1", runs, true), "Fake agent is working on this");
  // No run carries the waiting agent's name: every run in flight waits; nothing waits without it.
  assert.deepEqual([...waitingRunIds(runs, { agentName: "Someone" })], ["r1", "r2"]);
  assert.equal(waitingRunIds(runs, null).size, 0);
});

test("an item's weight counts the lines of its code blocks", async () => {
  const { commentWeight, CODE_LINE_WEIGHT } = await import("./ticket-timeline.ts");
  assert.equal(commentWeight("Plain words, `inline code` and a list:\n\n- one\n- two"), 1);
  assert.equal(commentWeight("Before\n\n```ts\nconst a = 1;\nconst b = 2;\n```\n\nAfter"), 1 + 2 * CODE_LINE_WEIGHT);
  assert.equal(commentWeight("~~~\nx\ny\nz\n~~~"), 1 + 3 * CODE_LINE_WEIGHT);
  // An unclosed fence counts to the end, as Markdown draws it.
  assert.equal(commentWeight("```\nx\ny"), 1 + 2 * CODE_LINE_WEIGHT);
  // A thread weighs its root and replies; anything else weighs one.
  const { itemWeight } = await import("./ticket-timeline.ts");
  const long = thread("t1", 1);
  const coded = { ...long, root: { ...long.root, content: "```\nx\n```" }, replies: [{ ...long.root, id: "r1", content: "ok" }] };
  assert.equal(itemWeight({ kind: "thread", id: "t1", at: at(1), thread: coded, live: [] }), 2 + CODE_LINE_WEIGHT);
  assert.equal(itemWeight({ kind: "lines", id: "l1", lines: [], collapsed: true }), 1);
});

test("an execution log row says when its run started, or was queued, and how it went", () => {
  const start = Date.parse(at(10));
  assert.equal(runTime(run("r", "completed", 9, { startedAt: at(10) })), formatTime(at(10)));
  assert.equal(runTime(run("q", "queued", 9, { startedAt: null })), formatTime(at(9)));
  assert.equal(runDetail(run("r", "completed", 10, { completedAt: at(22), tokens: 12_900 }), start), "12m 0s · 13k tokens");
  assert.equal(runDetail(run("r", "failed", 10, { completedAt: at(11) }), start), "1m 0s");
  assert.equal(runDetail(run("r", "cancelled", 10, { startedAt: null }), start), null);
  assert.equal(runDetail(run("r", "running", 10), start + 75_000), "1m 15s");
  assert.equal(runDetail(run("r", "running", 10), start + 75_000, true), "Waiting on you");
  assert.equal(runDetail(run("q", "queued", 10, { startedAt: null }), start), "Queued");
});
