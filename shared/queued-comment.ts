// A comment of yours still waiting behind an agent's run (issue #188): what can be done with it,
// and the one quiet line that says what happened. Modelled on Paseo's composer queue, whose rows
// have Edit, Send now (the up arrow) and Cancel.
import type { Comment, QueuedOutcome, RunEntry, Thread } from "./contracts.ts";

export interface QueuedActions {
  // The comment's queued run, and the agent it waits for.
  runId: string;
  agentName: string;
  // Into the running turn now: only while the run ahead is running and can take added messages.
  steer: boolean;
  // Taken back with its text put in the comment box (Paseo's Edit).
  edit: boolean;
  // Taken back so the agent never gets it.
  cancel: boolean;
}

// `local`: a Local (Paseo) connection, where each waiting comment is its own entry in the agent's
// queue. On Multica, replies posted to a thread before its run starts are merged into that run
// (under the newest), so taking that run back would take the earlier replies with it: none of the
// actions is offered then.
export function queuedActions(comment: Comment, thread: Thread, runs: RunEntry[], local = false): QueuedActions | null {
  if (!comment.mine) return null;
  const run = runs.find((candidate) => candidate.triggerCommentId === comment.id && candidate.status === "queued");
  if (!run) return null;
  if (!local) {
    const merged = [thread.root, ...thread.replies].some((other) => other.id !== comment.id && !other.authorIsAgent && other.createdAt >= run.createdAt);
    if (merged) return null;
  }
  // Removing a comment that has replies leaves an empty placeholder in Multica's thread.
  const answered = comment.id === thread.root.id && thread.replies.length > 0;
  if (answered) return null;
  const files = (comment.attachments ?? 0) > 0;
  const ahead = runs.find((other) => other !== run && other.agentName === run.agentName && other.status === "running");
  return { runId: run.id, agentName: run.agentName, steer: Boolean(ahead?.canSupplement) && !files, edit: !files, cancel: true };
}

// A Multica repost lands after every other root, or at the end of its own replies. Account
// for comments still in the outbox too. The buttons, Undo and the shortcut share this decision.
export function queuedTargets(threads: Thread[], runs: RunEntry[], local: boolean, pending: { parentId: string | null }[]) {
  const targets = new Map<string, { comment: Comment; actions: QueuedActions; last: boolean }>();
  if (!runs.some((run) => run.status === "queued")) return targets;
  const waiting = new Set(pending.map((entry) => entry.parentId));
  for (const thread of threads) {
    for (const comment of [thread.root, ...thread.replies]) {
      const actions = queuedActions(comment, thread, runs, local);
      if (!actions) continue;
      const last = comment === thread.root
        ? thread === threads.at(-1) && !waiting.has(null)
        : comment === thread.replies.at(-1) && !waiting.has(thread.root.id);
      // Paseo promotes the existing queue entry in place.
      if (!local && !last) actions.steer = false;
      targets.set(comment.id, { comment, actions, last });
    }
  }
  return targets;
}

// The line under the comment after the up arrow, from what the host reported. Null: nothing to say
// (withdrawn has its Undo row instead).
export function queuedNote(outcome: QueuedOutcome, agentName: string): string | null {
  switch (outcome) {
    case "steered":
      return "Added to the current run";
    case "queued":
    case "ended":
      return `The run ended first; ${agentName} handles this in the follow-up run`;
    case "coalesced":
      return `Added to ${agentName}'s next run`;
    case "deferred":
      return `${agentName} handles this later`;
    case "blocked":
      return `Multica didn't pass this to ${agentName}`;
    case "started":
      return `${agentName} has already started on this`;
    case "unsupported":
      return `This run can't take added messages; ${agentName} handles this after it`;
    case "gone":
      return "This comment isn't waiting any more";
    case "withdrawn":
      return null;
  }
}
