// Turns a review operation into the exact `gh` commands that carry it out. Pure, so the preview the
// user confirms and the commands that run are the same strings, and tests can pin them.
import type { PrOp, PrPage } from "../shared/contracts.ts";
import { STALE_HEAD, availability, failedRunIds, opAction } from "../shared/pr-rules.ts";
import { graphqlArgs } from "./gh.ts";

export const MUTATIONS = {
  // One inline comment, posted at once as a single-comment review.
  commentNow: `mutation CommentNow($pr: ID!, $sha: GitObjectID!, $path: String!, $line: Int!, $side: DiffSide!, $startLine: Int, $startSide: DiffSide, $body: String!) {
  addPullRequestReview(input: {pullRequestId: $pr, commitOID: $sha, event: COMMENT, threads: [{path: $path, line: $line, side: $side, startLine: $startLine, startSide: $startSide, body: $body}]}) { pullRequestReview { id state } }
}`,
  // Starts a pending review holding the first queued comment.
  startReview: `mutation StartReview($pr: ID!, $sha: GitObjectID!, $path: String!, $line: Int!, $side: DiffSide!, $startLine: Int, $startSide: DiffSide, $body: String!) {
  addPullRequestReview(input: {pullRequestId: $pr, commitOID: $sha, threads: [{path: $path, line: $line, side: $side, startLine: $startLine, startSide: $startSide, body: $body}]}) { pullRequestReview { id state } }
}`,
  // Adds a queued comment to the viewer's pending review.
  queueComment: `mutation QueueComment($review: ID!, $path: String!, $line: Int!, $side: DiffSide!, $startLine: Int, $startSide: DiffSide, $body: String!) {
  addPullRequestReviewThread(input: {pullRequestReviewId: $review, path: $path, line: $line, side: $side, startLine: $startLine, startSide: $startSide, body: $body}) { thread { id } }
}`,
  reply: `mutation Reply($thread: ID!, $body: String!) {
  addPullRequestReviewThreadReply(input: {pullRequestReviewThreadId: $thread, body: $body}) { comment { id } }
}`,
  resolve: `mutation Resolve($thread: ID!) {
  resolveReviewThread(input: {threadId: $thread}) { thread { id isResolved } }
}`,
  unresolve: `mutation Unresolve($thread: ID!) {
  unresolveReviewThread(input: {threadId: $thread}) { thread { id isResolved } }
}`,
  submitReview: `mutation SubmitReview($review: ID!, $event: PullRequestReviewEvent!, $body: String) {
  submitPullRequestReview(input: {pullRequestReviewId: $review, event: $event, body: $body}) { pullRequestReview { id state } }
}`,
  discardReview: `mutation DiscardReview($review: ID!) {
  deletePullRequestReview(input: {pullRequestReviewId: $review}) { pullRequestReview { id } }
}`,
  deleteComment: `mutation DeleteComment($id: ID!) {
  deletePullRequestReviewComment(input: {id: $id}) { pullRequestReview { id } }
}`,
  dismissReview: `mutation DismissReview($review: ID!, $message: String!) {
  dismissPullRequestReview(input: {pullRequestReviewId: $review, message: $message}) { pullRequestReview { id state } }
}`,
};

type Facts = Pick<PrPage, "pr" | "viewer" | "repo" | "pendingReview" | "checks" | "latestReviews" | "threads">;

function required(text: string, what: string): string {
  const trimmed = text.trim();
  if (!trimmed) throw new Error(`Write ${what} first`);
  return trimmed;
}

export function opCommands(facts: Facts, op: PrOp): string[][] {
  // Merge, review and line comments act on what the user saw: if the branch moved since, refuse
  // rather than approve, merge or anchor a comment on commits nobody has looked at.
  if ("headSha" in op && op.headSha !== facts.pr.headSha) throw new Error(STALE_HEAD);
  const action = opAction(op);
  if (action) {
    const verdict = availability(facts)[action];
    if (!verdict.ok) throw new Error(verdict.reason);
  }
  const { pr } = facts;
  const ref = [String(pr.number), "--repo", pr.repo];
  switch (op.kind) {
    case "comment":
      return [["pr", "comment", ...ref, "--body", required(op.body, "a comment")]];
    case "review": {
      const body = op.body.trim();
      // GitHub's reads can lag a moment behind a new pending review, so the client's id is still
      // submitted when the server sees none (GitHub refuses an id that isn't the viewer's pending
      // review). But only a pending review the server can see counts as holding comments, so an
      // unverified id never skips the "needs a body" check.
      const pendingId = facts.pendingReview?.id ?? op.pendingReviewId ?? null;
      const queued = facts.pendingReview ? facts.pendingReview.comments > 0 : false;
      if (op.event === "REQUEST_CHANGES" && !body && !queued) throw new Error("Say what needs to change");
      if (op.event === "COMMENT" && !body && !queued) throw new Error("Write a comment first");
      // With a pending review, GitHub only accepts submitting it, so the queued comments go along.
      if (pendingId) return [graphqlArgs(MUTATIONS.submitReview, { review: pendingId, event: op.event, body })];
      const flag = op.event === "APPROVE" ? "--approve" : op.event === "REQUEST_CHANGES" ? "--request-changes" : "--comment";
      return [["pr", "review", ...ref, flag, ...(body ? ["--body", body] : [])]];
    }
    case "line_comment": {
      const body = required(op.body, "a comment");
      if (op.startLine !== null && op.startLine >= op.line) throw new Error("A range has to start above where it ends");
      const where = { path: op.path, line: op.line, side: op.side, startLine: op.startLine, startSide: op.startLine === null ? null : op.side, body };
      if (op.pending && facts.pendingReview) return [graphqlArgs(MUTATIONS.queueComment, { review: facts.pendingReview.id, ...where })];
      return [graphqlArgs(op.pending ? MUTATIONS.startReview : MUTATIONS.commentNow, { pr: pr.id, sha: op.headSha, ...where })];
    }
    case "reply": {
      const thread = facts.threads.find((t) => t.id === op.threadId);
      if (!thread) throw new Error("That thread is gone; refresh");
      if (!thread.canReply) throw new Error("You can't reply in this thread");
      return [graphqlArgs(MUTATIONS.reply, { thread: op.threadId, body: required(op.body, "a reply") })];
    }
    case "resolve": {
      const thread = facts.threads.find((t) => t.id === op.threadId);
      if (!thread) throw new Error("That thread is gone; refresh");
      if (op.resolved ? !thread.canResolve : !thread.canUnresolve) throw new Error(op.resolved ? "You can't resolve this thread" : "You can't unresolve this thread");
      return [graphqlArgs(op.resolved ? MUTATIONS.resolve : MUTATIONS.unresolve, { thread: op.threadId })];
    }
    case "discard_review":
      return [graphqlArgs(MUTATIONS.discardReview, { review: facts.pendingReview!.id })];
    case "delete_pending_comment": {
      // Only a comment still queued in the viewer's pending review: the same mutation would delete
      // a published comment too.
      const queuedComment = facts.threads.some((thread) => thread.comments.some((comment) => comment.id === op.commentId && comment.pending));
      if (!queuedComment) throw new Error("That comment isn't in your pending review");
      return [graphqlArgs(MUTATIONS.deleteComment, { id: op.commentId })];
    }
    case "dismiss": {
      const review = facts.latestReviews.find((r) => r.id === op.reviewId);
      if (!review || (review.state !== "APPROVED" && review.state !== "CHANGES_REQUESTED")) throw new Error("Only an approval or a change request can be dismissed");
      return [graphqlArgs(MUTATIONS.dismissReview, { review: op.reviewId, message: required(op.message, "why you are dismissing it") })];
    }
    case "merge": {
      if (!facts.repo.mergeMethods.includes(op.method)) throw new Error(`The repository doesn't allow ${op.method} merges`);
      const mode = op.mode === "admin" ? ["--admin"] : op.mode === "auto" ? ["--auto"] : [];
      // --match-head-commit with the commit the user reviewed: GitHub refuses if anything was pushed
      // after it, even between this check and the merge.
      return [["pr", "merge", ...ref, `--${op.method}`, ...mode, ...(op.deleteBranch ? ["--delete-branch"] : []), "--match-head-commit", op.headSha]];
    }
    case "auto_off":
      return [["pr", "merge", ...ref, "--disable-auto"]];
    case "update_branch":
      return [["pr", "update-branch", ...ref, ...(op.rebase ? ["--rebase"] : [])]];
    case "ready":
      return [["pr", "ready", ...ref]];
    case "to_draft":
      return [["pr", "ready", ...ref, "--undo"]];
    case "close": {
      const comment = op.comment.trim();
      return [["pr", "close", ...ref, ...(comment ? ["--comment", comment] : []), ...(op.deleteBranch ? ["--delete-branch"] : [])]];
    }
    case "reopen":
      return [["pr", "reopen", ...ref]];
    case "edit": {
      const verdicts = availability(facts);
      const args: string[] = [];
      const need = (name: "assignees" | "reviewers" | "labels") => {
        if (!verdicts[name].ok) throw new Error(verdicts[name].reason!);
      };
      if (op.title !== null) {
        if (!op.title.trim()) throw new Error("A title can't be empty");
        if (op.title.trim() !== pr.title) args.push("--title", op.title.trim());
      }
      if (op.body !== null && op.body !== pr.body) args.push("--body", op.body);
      if (op.addAssignees.length || op.removeAssignees.length) need("assignees");
      if (op.addReviewers.length || op.removeReviewers.length) need("reviewers");
      if (op.addLabels.length || op.removeLabels.length) need("labels");
      for (const login of op.addAssignees) args.push("--add-assignee", login);
      for (const login of op.removeAssignees) args.push("--remove-assignee", login);
      for (const login of op.addReviewers) {
        if (login === pr.author) throw new Error("The author can't review their own pull request");
        args.push("--add-reviewer", login);
      }
      for (const login of op.removeReviewers) args.push("--remove-reviewer", login);
      for (const label of op.addLabels) args.push("--add-label", label);
      for (const label of op.removeLabels) args.push("--remove-label", label);
      if (args.length === 0) throw new Error("Nothing changed");
      return [["pr", "edit", ...ref, ...args]];
    }
    case "rerun_failed":
      return failedRunIds(facts.checks).map((runId) => ["run", "rerun", String(runId), "--failed", "--repo", pr.repo]);
  }
}

export const DONE_MESSAGES: Record<PrOp["kind"], string> = {
  comment: "Comment posted.",
  review: "Review submitted.",
  line_comment: "Comment posted.",
  reply: "Reply posted.",
  resolve: "Thread updated.",
  discard_review: "Pending review discarded.",
  delete_pending_comment: "Comment removed from your review.",
  dismiss: "Review dismissed.",
  merge: "Merged.",
  auto_off: "Auto-merge is off.",
  update_branch: "Branch updated.",
  ready: "Ready for review.",
  to_draft: "Converted to draft.",
  close: "Closed.",
  reopen: "Reopened.",
  edit: "Saved.",
  rerun_failed: "Re-running failed jobs.",
};

export function doneMessage(op: PrOp): string {
  if (op.kind === "review") return op.event === "APPROVE" ? "Approved." : op.event === "REQUEST_CHANGES" ? "Changes requested." : "Review submitted.";
  if (op.kind === "line_comment" && op.pending) return "Added to your review.";
  if (op.kind === "merge" && op.mode === "auto") return "Auto-merge is on.";
  if (op.kind === "update_branch") return op.rebase ? "Branch rebased on the base branch." : "Base branch merged in.";
  return DONE_MESSAGES[op.kind];
}
