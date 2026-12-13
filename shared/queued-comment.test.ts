import assert from "node:assert/strict";
import { test } from "node:test";
import type { Comment, RunEntry, Thread } from "./contracts.ts";
import { queuedActions, queuedNote, queuedTargets } from "./queued-comment.ts";

const at = (seconds: number) => `2026-01-01T10:00:${String(seconds).padStart(2, "0")}Z`;
const comment = (id: string, extra: Partial<Comment> = {}): Comment => ({ id, authorName: "You", authorIsAgent: false, content: id, createdAt: at(10), mine: true, attachments: 0, ...extra });
const run = (id: string, status: string, extra: Partial<RunEntry> = {}): RunEntry => ({ id, agentName: "Builder", status, trigger: "", createdAt: at(10), startedAt: null, completedAt: null, tokens: null, latestStep: null, ...extra });
const thread = (root: Comment, ...replies: Comment[]): Thread => ({ root, replies });

const running = run("r1", "running", { createdAt: at(1), canSupplement: true });
const queued = run("r2", "queued", { triggerCommentId: "c1" });

test("the arrow, Edit and Cancel on your comment while its run waits behind a run that takes added messages", () => {
  const c1 = comment("c1");
  assert.deepEqual(queuedActions(c1, thread(c1), [running, queued]), { runId: "r2", agentName: "Builder", steer: true, edit: true, cancel: true });
});

test("no arrow when the run ahead can't take added messages, has ended, or the comment has files; Edit and Cancel stay", () => {
  const c1 = comment("c1");
  assert.equal(queuedActions(c1, thread(c1), [{ ...running, canSupplement: undefined }, queued])?.steer, false);
  assert.equal(queuedActions(c1, thread(c1), [{ ...running, status: "completed" }, queued])?.steer, false);
  // Another agent's run doesn't count.
  assert.equal(queuedActions(c1, thread(c1), [{ ...running, agentName: "Reviewer" }, queued])?.steer, false);
  const files = comment("c1", { attachments: 2 });
  assert.deepEqual(queuedActions(files, thread(files), [running, queued]), { runId: "r2", agentName: "Builder", steer: false, edit: false, cancel: true });
});

test("nothing once the queued run started, on other people's comments, on an answered comment or on replies merged into one run", () => {
  const c1 = comment("c1");
  assert.equal(queuedActions(c1, thread(c1), [running, { ...queued, status: "dispatched" }]), null);
  assert.equal(queuedActions(c1, thread(c1), [running]), null);
  const sams = comment("c1", { mine: false, authorName: "Sam" });
  assert.equal(queuedActions(sams, thread(sams), [running, queued]), null);
  const older = comment("c1", { mine: undefined });
  assert.equal(queuedActions(older, thread(older), [running, queued]), null);
  assert.equal(queuedActions(c1, thread(c1, comment("a", { authorIsAgent: true, mine: false })), [running, queued]), null);
  // Multica merged two replies into the run named by the newer: neither can go alone.
  const root = comment("root", { authorIsAgent: true, mine: false, createdAt: at(0) });
  const first = comment("c0", { createdAt: at(10) });
  const second = comment("c1", { createdAt: at(12) });
  assert.equal(queuedActions(second, thread(root, first, second), [running, queued]), null);
  // On a local connection each waiting comment is its own queue entry.
  assert.equal(queuedActions(second, thread(root, first, second), [running, queued], true)?.steer, true);
});

test("only a repost that keeps its place gets an arrow, including pending comments and replies", () => {
  const first = comment("c1");
  const next = comment("c2");
  const runs = [running, queued, { ...queued, id: "r3", triggerCommentId: next.id }];
  const roots = [thread(first), thread(next)];
  const targets = queuedTargets(roots, runs, false, []);
  assert.deepEqual(targets.get(first.id)?.actions, { runId: "r2", agentName: "Builder", steer: false, edit: true, cancel: true });
  assert.equal(targets.get(next.id)?.actions.steer, true);
  assert.equal(queuedTargets(roots, runs, false, [{ parentId: null }]).get(next.id)?.actions.steer, false);
  assert.equal(queuedTargets(roots, runs, true, []).get(first.id)?.actions.steer, true);
  const root = comment("root", { authorIsAgent: true, mine: false });
  const replies = [thread(root, first), thread(next)];
  assert.equal(queuedTargets(replies, runs, false, []).get(first.id)?.actions.steer, true);
  assert.equal(queuedTargets(replies, runs, false, [{ parentId: root.id }]).get(first.id)?.actions.steer, false);
  assert.equal(queuedTargets([thread(root, first, comment("reply", { authorIsAgent: true, mine: false }))], runs, false, []).get(first.id)?.actions.steer, false);
});

test("one quiet line per outcome", () => {
  assert.equal(queuedNote("steered", "Builder"), "Added to the current run");
  assert.equal(queuedNote("queued", "Builder"), "The run ended first; Builder handles this in the follow-up run");
  assert.equal(queuedNote("ended", "Builder"), "The run ended first; Builder handles this in the follow-up run");
  assert.equal(queuedNote("coalesced", "Builder"), "Added to Builder's next run");
  assert.equal(queuedNote("deferred", "Builder"), "Builder handles this later");
  assert.equal(queuedNote("blocked", "Builder"), "Multica didn't pass this to Builder");
  assert.equal(queuedNote("started", "Builder"), "Builder has already started on this");
  assert.equal(queuedNote("unsupported", "Builder"), "This run can't take added messages; Builder handles this after it");
  assert.equal(queuedNote("gone", "Builder"), "This comment isn't waiting any more");
  assert.equal(queuedNote("withdrawn", "Builder"), null);
});
