import assert from "node:assert/strict";
import { test } from "node:test";
import { checkQueued, moveQueued, runComment, steerKey, steerOutcome, withdrawnInTime, type QueuedCli, type RawQueuedRun, type RawThreadComment } from "./queued-comment.ts";

const me = "u-me";
const comment = (id: string, extra: Partial<RawThreadComment> = {}): RawThreadComment => ({ id, parent_id: null, author_type: "member", author_id: me, content: `text of ${id}`, created_at: "2026-01-01T10:00:05Z", attachments: [], ...extra });
const running: RawQueuedRun = { id: "r-run", agent_id: "a1", status: "running", created_at: "2026-01-01T10:00:00Z", can_supplement: true, trigger_comment_id: "c0" };
const queued: RawQueuedRun = { id: "r-q", agent_id: "a1", status: "queued", created_at: "2026-01-01T10:00:05Z", trigger_comment_id: "c1" };

test("the outcome per agent comes from trigger_outcomes, else from the CLI's report on stderr", () => {
  assert.equal(steerOutcome({ trigger_outcomes: [{ target_id: "a1", status: "steered" }] }, "", "a1"), "steered");
  assert.equal(steerOutcome({ trigger_outcomes: [{ target_id: "a2", status: "steered" }, { target_id: "a1", status: "coalesced" }] }, "", "a1"), "coalesced");
  assert.equal(steerOutcome({}, "Steered run r (Builder): added to the running turn", "a1"), "steered");
  assert.equal(steerOutcome({}, "Not steered run r (Builder): deferred; …", "a1"), "deferred");
  assert.equal(steerOutcome({}, "", "a1"), "queued");
  assert.equal(steerOutcome({ trigger_outcomes: [{ target_id: "a1", status: "something new" }] }, "", "a1"), "queued");
});

test("a cancel took the run back only when it was never dispatched", () => {
  assert.equal(withdrawnInTime({ ...queued, status: "cancelled", dispatched_at: null }), true);
  assert.equal(withdrawnInTime({ ...queued, status: "cancelled", dispatched_at: "2026-01-01T10:01:00Z" }), false);
  assert.equal(withdrawnInTime({ ...queued, status: "completed" }), false);
});

test("a rerun keeps its comment in trigger_comment_id; older runs name it in the evidence", () => {
  assert.equal(runComment({ ...queued, attribution: { evidence: { kind: "issue_assignment", ref_id: "issue" } } }), "c1");
  assert.equal(runComment({ ...queued, trigger_comment_id: null, attribution: { evidence: { kind: "comment_mention", ref_id: "c9" } } }), "c9");
  assert.equal(steerKey("c1"), "paseo-steer-c1");
});

test("checks before anything changes", () => {
  const input = { commentId: "c1", runId: "r-q", action: "steer" as const };
  assert.equal(checkQueued(input, [running, queued], [comment("c1")], me).ok, true);
  assert.deepEqual(checkQueued(input, [running, queued], [], me), { ok: false, outcome: "gone", agentId: "a1" });
  assert.deepEqual(checkQueued(input, [running, { ...queued, status: "dispatched" }], [comment("c1")], me), { ok: false, outcome: "started", agentId: "a1" });
  assert.deepEqual(checkQueued(input, [{ ...running, status: "completed" }, queued], [comment("c1")], me), { ok: false, outcome: "ended", agentId: "a1" });
  assert.deepEqual(checkQueued(input, [{ ...running, can_supplement: false }, queued], [comment("c1")], me), { ok: false, outcome: "unsupported", agentId: "a1" });
  // Withdraw doesn't need the run ahead.
  assert.equal(checkQueued({ ...input, action: "withdraw" }, [queued], [comment("c1")], me).ok, true);
  assert.throws(() => checkQueued(input, [running, queued], [comment("c1", { author_id: "u-sam" })], me), /your own/);
  assert.throws(() => checkQueued(input, [running, queued], [comment("c1", { attachments: [{}] })], me), /files/);
  assert.throws(() => checkQueued(input, [running, queued], [comment("c1"), comment("c2", { parent_id: "c1", author_type: "agent", author_id: "a1" })], me), /replies/);
  // Two replies merged into one queued run: neither goes alone.
  const merged = [comment("root", { created_at: "2026-01-01T09:00:00Z", author_type: "agent", author_id: "a1" }), comment("c0r", { parent_id: "root" }), comment("c1", { parent_id: "root" })];
  assert.throws(() => checkQueued(input, [running, queued], merged, me), /merged/);
});

function cli(overrides: Partial<QueuedCli> = {}): QueuedCli & { calls: string[] } {
  const calls: string[] = [];
  const base: QueuedCli = {
    runs: async () => [running, queued],
    thread: async () => [comment("c1")],
    me: async () => me,
    cancel: async (_issue, runId) => (calls.push(`cancel ${runId}`), { ...queued, status: "cancelled", dispatched_at: null }),
    rerun: async (_issue, runId) => (calls.push(`rerun ${runId}`), {}),
    post: async (_issue, content, parent, steer, key) => (calls.push(`post ${steer} ${key} ${parent} ${content}`), { output: { id: "c1-copy", trigger_outcomes: [{ target_id: "a1", status: "steered" }] }, stderr: "" }),
    remove: async (id) => (calls.push(`remove ${id}`), ""),
    agentName: async () => "Builder",
  };
  return Object.assign({ ...base, ...overrides }, { calls });
}

const steer = { issueId: "i1", commentId: "c1", runId: "r-q", action: "steer" as const };

test("steer: cancel the queued run, post the copy into the turn, remove the original, in that order", async () => {
  const fake = cli();
  const result = await moveQueued(fake, steer);
  assert.deepEqual(result, { outcome: "steered", agentName: "Builder", commentId: "c1-copy", content: null, parentId: null });
  assert.deepEqual(fake.calls, ["cancel r-q", "post r-run paseo-steer-c1 null text of c1", "remove c1"]);
});

test("steer: the queued run started just before the cancel; it is queued again and nothing else happens", async () => {
  const calls: string[] = [];
  const fake = cli({ cancel: async () => ({ ...queued, status: "cancelled", dispatched_at: "2026-01-01T10:01:00Z" }), rerun: async (_i, id) => (calls.push(`rerun ${id}`), {}), post: async () => assert.fail("no post") });
  assert.equal((await moveQueued(fake, steer)).outcome, "started");
  assert.deepEqual(calls, ["rerun r-q"]);
  // It had already finished: nothing to put back.
  const done = cli({ cancel: async () => ({ ...queued, status: "completed" }), rerun: async () => assert.fail("no rerun") });
  assert.equal((await moveQueued(done, steer)).outcome, "started");
});

test("steer: a post that keeps failing puts the queued run back, so the message isn't lost; one that lands on a retry isn't posted twice", async () => {
  const calls: string[] = [];
  const failing = cli({ post: async () => (calls.push("post"), Promise.reject(new Error("server unreachable"))), rerun: async (_i, id) => (calls.push(`rerun ${id}`), {}), remove: async () => assert.fail("the original stays") });
  await assert.rejects(moveQueued(failing, steer), /stays queued: server unreachable/);
  assert.deepEqual(calls, ["post", "post", "post", "rerun r-q"]);
  let tries = 0;
  const flaky = cli({ post: async () => (++tries === 1 ? Promise.reject(new Error("reset")) : { output: { id: "c1-copy", trigger_outcomes: [{ target_id: "a1", status: "steered" }] }, stderr: "Comment was already posted" }) });
  assert.equal((await moveQueued(flaky, steer)).commentId, "c1-copy");
  assert.equal(tries, 2);
});

test("withdraw: cancel then remove, returning the text; a failed remove puts the run back unless the comment went anyway", async () => {
  const fake = cli({ thread: async () => [comment("c1", { parent_id: "root" }), comment("root", { created_at: "2026-01-01T09:00:00Z", author_type: "agent", author_id: "a1" })] });
  assert.deepEqual(await moveQueued(fake, { ...steer, action: "withdraw" }), { outcome: "withdrawn", agentName: "Builder", commentId: null, content: "text of c1", parentId: "root" });
  assert.deepEqual(fake.calls, ["cancel r-q", "remove c1"]);
  const calls: string[] = [];
  const stuck = cli({ remove: async () => Promise.reject(new Error("timeout")), rerun: async (_i, id) => (calls.push(`rerun ${id}`), {}) });
  await assert.rejects(moveQueued(stuck, { ...steer, action: "withdraw" }), /stays queued/);
  assert.deepEqual(calls, ["rerun r-q"]);
  let reads = 0;
  const lost = cli({ remove: async () => Promise.reject(new Error("timeout")), thread: async () => (++reads === 1 ? [comment("c1")] : []), rerun: async () => assert.fail("it went") });
  assert.equal((await moveQueued(lost, { ...steer, action: "withdraw" })).outcome, "withdrawn");
});
