// A comment of yours waiting behind a run, moved into the running turn or taken back (issue #188),
// on a Multica connection. The steps run on the host in one RPC, so a phone closed straight after
// the tap changes nothing.
//
// What a real Multica (0.14.1) offers, found on a test server: no command or route moves a comment
// already posted into a run. `issue comment add --steer <run>` posts a new comment straight into a
// running turn (the server puts the agent's mention in front of the text and reports, per agent,
// steered or why not: queued, coalesced, deferred, blocked). `issue cancel-task` on a queued run
// cancels it and leaves `dispatched_at` null; on a finished run it answers with the run unchanged;
// on a dispatched one it interrupts it. `issue comment delete` also cancels the runs the comment
// started. `issue rerun-task` queues a cancelled run again with the same trigger comment.
//
// So the up arrow: check that the comment's run is still queued and the run ahead is running and
// takes added messages; cancel the queued run (the gate: had it started, it is queued again and
// nothing else changes); post the same text with `--steer`, the same parent and a key derived from
// the comment id (a repeat returns that same comment); then delete the original. If the post can't
// be made, the queued run is queued again, so the message is never lost; it is never delivered
// twice, since the queued run is gone before the copy is posted. Withdraw (Cancel, Edit): cancel
// the queued run, then delete the comment.
import type { QueuedOutcome } from "../shared/contracts.ts";

export interface RawQueuedRun {
  id: string;
  agent_id?: string;
  status: string;
  created_at: string;
  dispatched_at?: string | null;
  can_supplement?: boolean;
  trigger_comment_id?: string | null;
  attribution?: { evidence?: { kind?: string; ref_id?: string | null } | null } | null;
}

export interface RawThreadComment {
  id: string;
  parent_id: string | null;
  author_type: string;
  author_id: string;
  content: string;
  created_at: string;
  attachments?: unknown[] | null;
}

export interface QueuedCli {
  runs(issueId: string): Promise<RawQueuedRun[]>;
  // The thread the comment is in (`issue comment list --thread <id> --full`).
  thread(issueId: string, commentId: string): Promise<RawThreadComment[]>;
  me(): Promise<string>;
  cancel(issueId: string, runId: string): Promise<RawQueuedRun>;
  rerun(issueId: string, runId: string): Promise<unknown>;
  post(issueId: string, content: string, parentId: string | null, steerRunId: string, key: string): Promise<{ output: unknown; stderr: string }>;
  remove(commentId: string): Promise<unknown>;
  agentName(agentId: string): Promise<string>;
}

export interface QueuedResult {
  outcome: QueuedOutcome;
  agentName: string;
  commentId: string | null;
  content: string | null;
  parentId: string | null;
}

export function steerKey(commentId: string): string {
  return `paseo-steer-${commentId}`;
}

// The comment a run was started by: Multica's own field, else the attribution's evidence (a rerun's
// evidence is the assignment, but it keeps trigger_comment_id).
export function runComment(run: RawQueuedRun): string | null {
  if (run.trigger_comment_id) return run.trigger_comment_id;
  const evidence = run.attribution?.evidence;
  return evidence?.ref_id && /comment|mention|reply/.test(evidence.kind ?? "") ? evidence.ref_id : null;
}

// What Multica did with the steered copy for this agent: `trigger_outcomes` in the JSON, else the
// CLI's report on stderr ("Steered run …" / "Not steered run …: queued; …").
export function steerOutcome(output: unknown, stderr: string, agentId: string): QueuedOutcome {
  const outcomes = (output as { trigger_outcomes?: { target_id?: string; status?: string }[] | null } | null)?.trigger_outcomes ?? [];
  const mine = outcomes.find((item) => item.target_id === agentId) ?? (outcomes.length === 1 ? outcomes[0] : undefined);
  const status = mine?.status ?? (/^Steered run/m.test(stderr) ? "steered" : (/Not steered run [^:]*:\s*(\w+)/m.exec(stderr)?.[1] ?? "queued"));
  return (["steered", "queued", "coalesced", "deferred", "blocked"] as const).find((known) => known === status) ?? "queued";
}

// Whether cancelling took the run back before it started: Multica answers with the run, cancelled
// and never dispatched. Anything else means the agent already had it.
export function withdrawnInTime(answer: RawQueuedRun): boolean {
  return answer.status === "cancelled" && !answer.dispatched_at;
}

export type QueuedCheck = { ok: true; comment: RawThreadComment; queued: RawQueuedRun; running: RawQueuedRun | null } | { ok: false; outcome: QueuedOutcome; agentId: string | null };

// Everything checked before anything changes.
export function checkQueued(input: { commentId: string; runId: string; action: "steer" | "withdraw" }, runs: RawQueuedRun[], thread: RawThreadComment[], me: string): QueuedCheck {
  const comment = thread.find((item) => item.id === input.commentId);
  const queued = runs.find((run) => run.id === input.runId);
  if (!comment || !queued || runComment(queued) !== comment.id) return { ok: false, outcome: "gone", agentId: queued?.agent_id ?? null };
  if (comment.author_type !== "member" || comment.author_id !== me) throw new Error("Only your own comments can be moved or taken back.");
  if (queued.status !== "queued") return { ok: false, outcome: ["dispatched", "running", "waiting_local_directory"].includes(queued.status) ? "started" : "gone", agentId: queued.agent_id ?? null };
  // Replies posted before a thread's run starts are merged into that run (under the newest), and a
  // comment with replies would leave a placeholder: the client offers nothing then, and neither does this.
  if (thread.some((other) => other.id !== comment.id && other.author_type !== "agent" && other.created_at >= queued.created_at)) throw new Error("Multica merged this comment's run with other replies; it can't be moved on its own.");
  if (!comment.parent_id && thread.some((other) => other.parent_id === comment.id)) throw new Error("This comment has replies; it can't be moved.");
  if (input.action === "withdraw") return { ok: true, comment, queued, running: null };
  if ((comment.attachments?.length ?? 0) > 0) throw new Error("Multica can't add a comment with files to a running turn.");
  const running = runs.find((run) => run.agent_id === queued.agent_id && run.status === "running") ?? null;
  if (!running) return { ok: false, outcome: "ended", agentId: queued.agent_id ?? null };
  if (!running.can_supplement) return { ok: false, outcome: "unsupported", agentId: queued.agent_id ?? null };
  return { ok: true, comment, queued, running };
}

const POST_ATTEMPTS = 3;

export async function moveQueued(cli: QueuedCli, input: { issueId: string; commentId: string; runId: string; action: "steer" | "withdraw" }): Promise<QueuedResult> {
  const [runs, thread, me] = await Promise.all([cli.runs(input.issueId), cli.thread(input.issueId, input.commentId), cli.me()]);
  const check = checkQueued(input, runs, thread, me);
  const name = async (agentId: string | null | undefined) => (agentId ? cli.agentName(agentId) : "The agent");
  const result = async (outcome: QueuedOutcome, agentId: string | null | undefined, rest: Partial<QueuedResult> = {}): Promise<QueuedResult> => ({
    outcome,
    agentName: await name(agentId),
    commentId: rest.commentId ?? null,
    content: rest.content ?? null,
    parentId: rest.parentId ?? null,
  });
  if (!check.ok) return result(check.outcome, check.agentId, { commentId: check.outcome === "gone" ? null : input.commentId });
  const { comment, queued, running } = check;

  // The gate: the queued run is taken back, or the agent already has it.
  const answer = await cli.cancel(input.issueId, queued.id);
  if (!withdrawnInTime(answer)) {
    // Cancelled just as it was dispatched: queue it again, so the comment goes on as before.
    if (answer.status === "cancelled") await cli.rerun(input.issueId, queued.id).catch(() => {});
    return result("started", queued.agent_id, { commentId: comment.id });
  }
  const restore = async (why: string): Promise<never> => {
    await cli.rerun(input.issueId, queued.id).catch(() => {});
    throw new Error(why);
  };

  if (input.action === "withdraw") {
    try {
      await cli.remove(comment.id);
    } catch (error) {
      // The answer may have been lost after the delete went through.
      const still = await cli.thread(input.issueId, comment.id).then((items) => items.some((item) => item.id === comment.id), () => true);
      if (still) return restore(`The comment couldn't be removed, so it stays queued: ${(error as Error).message}`);
    }
    return result("withdrawn", queued.agent_id, { content: comment.content, parentId: comment.parent_id });
  }

  let posted: { output: unknown; stderr: string } | null = null;
  let lastError: Error | null = null;
  for (let attempt = 0; attempt < POST_ATTEMPTS && !posted; attempt++) {
    try {
      posted = await cli.post(input.issueId, comment.content, comment.parent_id, running!.id, steerKey(comment.id));
    } catch (error) {
      lastError = error as Error;
    }
  }
  if (!posted) return restore(`It couldn't be added to the run, so it stays queued: ${lastError?.message ?? "no answer"}`);
  const outcome = steerOutcome(posted.output, posted.stderr, queued.agent_id ?? "");
  const copy = (posted.output as { id?: string } | null)?.id ?? null;
  // The copy has it now; the original goes. A failure here leaves both in the thread, the message
  // still delivered once (its own run is cancelled).
  await cli.remove(comment.id).catch(() => cli.remove(comment.id).catch(() => {}));
  return result(outcome, queued.agent_id, { commentId: copy });
}
