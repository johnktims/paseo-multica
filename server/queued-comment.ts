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
// Cancel the queued run before posting a keyed copy. If every answer is lost, reconcile
// against Multica's comments and runs before deciding whether to restore the original.
import type { QueuedOutcome } from "../shared/contracts.ts";
import { replayed } from "./comment-add.ts";
import { buildThreads } from "./comments.ts";

export interface RawQueuedRun {
  id: string;
  agent_id?: string;
  status: string;
  created_at: string;
  dispatched_at?: string | null;
  can_supplement?: boolean;
  supplement_comment_ids?: string[] | null;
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
  // Without a thread id include other roots too: a repost of a root starts its own thread.
  comments(issueId: string, threadId?: string): Promise<RawThreadComment[]>;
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
export function checkQueued(input: { commentId: string; runId: string; action: "steer" | "withdraw" }, runs: RawQueuedRun[], comments: RawThreadComment[], me: string): QueuedCheck {
  const comment = comments.find((item) => item.id === input.commentId);
  const queued = runs.find((run) => run.id === input.runId);
  if (!comment || !queued || runComment(queued) !== comment.id) return { ok: false, outcome: "gone", agentId: queued?.agent_id ?? null };
  if (comment.author_type !== "member" || comment.author_id !== me) throw new Error("Only your own comments can be moved or taken back.");
  if (queued.status !== "queued") return { ok: false, outcome: ["dispatched", "running", "waiting_local_directory"].includes(queued.status) ? "started" : "gone", agentId: queued.agent_id ?? null };
  const threads = buildThreads(comments);
  const home = threads.find(({ root, replies }) => root === comment || replies.includes(comment))!;
  const thread = [home.root, ...home.replies];
  // Replies posted before a thread's run starts are merged into that run (under the newest), and a
  // comment with replies would leave a placeholder: the client offers nothing then, and neither does this.
  if (thread.some((other) => other.id !== comment.id && other.author_type !== "agent" && other.created_at >= queued.created_at)) throw new Error("Multica merged this comment's run with other replies; it can't be moved on its own.");
  if (!comment.parent_id && thread.some((other) => other.parent_id === comment.id)) throw new Error("This comment has replies; it can't be moved.");
  if (input.action === "withdraw") return { ok: true, comment, queued, running: null };
  if ((comment.attachments?.length ?? 0) > 0) throw new Error("Multica can't add a comment with files to a running turn.");
  const running = runs.find((run) => run.agent_id === queued.agent_id && run.status === "running") ?? null;
  if (!running) return { ok: false, outcome: "ended", agentId: queued.agent_id ?? null };
  if (!running.can_supplement) return { ok: false, outcome: "unsupported", agentId: queued.agent_id ?? null };
  // A stale arrow (or shortcut) must not move the comment past a newer root or reply.
  const last = comment.parent_id ? home.replies.at(-1) === comment : threads.at(-1) === home;
  if (!last) throw new Error("A newer comment arrived. Sending this now would move it out of order.");
  return { ok: true, comment, queued, running };
}

// A replay can return just the stored comment. Even after a turn ends, supplement_comment_ids
// identifies the comments it received. For a lost answer also check the author, parent and text,
// excluding every id we saw before posting. A matching sentence alone isn't proof of delivery.
async function recoverPost(cli: QueuedCli, issueId: string, running: RawQueuedRun, original: RawThreadComment, before: RawThreadComment[], replayId?: string) {
  const uncertain = new Error("The original run was cancelled. Delivery couldn't be verified. Check the comments and runs before sending again.");
  const [after, runs] = await Promise.all([
    replayId ? [] : cli.comments(issueId, original.parent_id ?? undefined),
    cli.runs(issueId),
  ]).catch(() => { throw uncertain; });
  const added = runs.find((run) => run.id === running.id)?.supplement_comment_ids ?? [];
  let copy = replayId;
  if (!copy) {
    const known = new Set(before.map((item) => item.id));
    const matches = after.filter((item) => {
      if (known.has(item.id) || item.parent_id !== original.parent_id || item.author_id !== original.author_id || item.author_type !== original.author_type) return false;
      const text = item.content.trim();
      if (text === original.content.trim()) return true;
      const mention = /^\[@[^\]]+\]\(mention:\/\/agent\/([^)]*)\)\s+/.exec(text);
      return mention && mention[1] === running.agent_id && text.slice(mention[0].length) === original.content.trim();
    });
    if (!matches.length) {
      // Do not restore from an incomplete read, or when the run saw a new message we can't identify.
      if (!after.some((item) => item.id === original.id) || added.some((id) => !running.supplement_comment_ids?.includes(id))) throw uncertain;
      return null;
    }
    if (matches.length !== 1) throw uncertain;
    copy = matches[0]!.id;
  }
  if (added.includes(copy)) return { id: copy, outcome: "steered" as const };
  if (runs.some((run) => run.agent_id === running.agent_id && runComment(run) === copy)) return { id: copy, outcome: "queued" as const };
  throw uncertain;
}

const POST_ATTEMPTS = 3;

export async function moveQueued(cli: QueuedCli, input: { issueId: string; commentId: string; runId: string; action: "steer" | "withdraw" }): Promise<QueuedResult> {
  const [runs, comments, me] = await Promise.all([cli.runs(input.issueId), cli.comments(input.issueId, input.action === "withdraw" ? input.commentId : undefined), cli.me()]);
  const check = checkQueued(input, runs, comments, me);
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

  const restore = async () => {
    try {
      await cli.rerun(input.issueId, queued.id);
    } catch {
      throw new Error("The original run was cancelled. Multica couldn't confirm a replacement. Check the runs and send the comment again if it is no longer queued.");
    }
  };

  // The gate: the queued run is taken back, or the agent already has it.
  const answer = await cli.cancel(input.issueId, queued.id);
  if (!withdrawnInTime(answer)) {
    if (answer.status === "cancelled") await restore();
    return result("started", queued.agent_id, { commentId: comment.id });
  }

  if (input.action === "withdraw") {
    try {
      await cli.remove(comment.id);
    } catch (error) {
      // The answer may have been lost after the delete went through.
      const still = await cli.comments(input.issueId, comment.id).then((items) => items.some((item) => item.id === comment.id), () => true);
      if (still) {
        await restore();
        throw new Error(`The comment couldn't be removed, so it stays queued: ${(error as Error).message}`);
      }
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
  const output = posted?.output as { id?: string; trigger_outcomes?: unknown[] } | null;
  let copy = output?.id;
  let outcome = steerOutcome(output, posted?.stderr ?? "", queued.agent_id ?? "");
  if (!copy || (posted && replayed(posted.stderr) && !output?.trigger_outcomes?.length)) {
    const recovered = await recoverPost(cli, input.issueId, running!, comment, comments, copy);
    if (!recovered) {
      await restore();
      throw new Error(`It couldn't be added to the run, so it stays queued: ${lastError?.message ?? "no answer"}`);
    }
    copy = recovered.id;
    outcome = recovered.outcome;
  }
  // Once delivery is confirmed, a problem removing the original must never cause a rerun.
  try {
    await cli.remove(comment.id).catch(() => cli.remove(comment.id));
  } catch {
    const left = await cli.comments(input.issueId, comment.id).then((items) => items.some((item) => item.id === comment.id), () => true);
    if (left) throw new Error("The new comment was posted. The original may still be visible, but its run was cancelled. Do not send it again.");
  }
  return result(outcome, queued.agent_id, { commentId: copy });
}
