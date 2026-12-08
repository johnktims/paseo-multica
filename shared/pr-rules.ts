// Which pull request actions the viewer can take, and why not when they can't. The client uses it to
// show, disable and explain buttons; the server checks it again before running anything.
import type { MergeMethod, PrListRow, PrOp, PrPage } from "./contracts.ts";

// The error the server gives when an op names a head commit that is no longer the PR's head. The
// client matches on it to reload the PR and show what changed.
export const STALE_HEAD = "The branch changed since you loaded it — review the new commits";

export function isStaleHead(error: unknown): boolean {
  return error instanceof Error && error.message.includes(STALE_HEAD);
}

export type Verdict = { ok: true; reason: null } | { ok: false; reason: string };

const yes: Verdict = { ok: true, reason: null };
const no = (reason: string): Verdict => ({ ok: false, reason });

export type ActionName =
  | "comment"
  | "approve"
  | "request_changes"
  | "review_comment"
  | "line_comment"
  | "submit_review"
  | "discard_review"
  | "dismiss"
  | "merge"
  | "admin_merge"
  | "auto_merge"
  | "auto_off"
  | "update_branch"
  | "ready"
  | "to_draft"
  | "close"
  | "reopen"
  | "edit"
  | "assignees"
  | "reviewers"
  | "labels"
  | "rerun_failed";

type Facts = Pick<PrPage, "pr" | "viewer" | "repo" | "pendingReview" | "checks" | "latestReviews">;

const WRITE = new Set(["WRITE", "MAINTAIN", "ADMIN"]);

export function canWrite(facts: Pick<PrPage, "viewer">): boolean {
  return WRITE.has(facts.viewer.permission ?? "");
}

export function failedRunIds(checks: PrPage["checks"]): number[] {
  return [...new Set(checks.filter((c) => c.result === "failed" && c.runId).map((c) => c.runId!))];
}

// Why a normal (non-admin) merge is blocked, from GitHub's mergeStateStatus and mergeable.
export function mergeBlocker(pr: PrPage["pr"]): string | null {
  if (pr.mergeable === "CONFLICTING" || pr.mergeStateStatus === "DIRTY") return "It has merge conflicts with the base branch";
  switch (pr.mergeStateStatus) {
    case "CLEAN":
    case "HAS_HOOKS":
    case "UNSTABLE":
      return null;
    case "BEHIND":
      return "The branch is behind the base branch and the base requires it to be up to date";
    case "BLOCKED":
      return "Required reviews or checks haven't passed";
    case "DRAFT":
      return "It is a draft";
    default:
      return "GitHub is still working out whether it can be merged; refresh in a moment";
  }
}

export function availability(facts: Facts): Record<ActionName, Verdict> {
  const { pr, viewer, repo } = facts;
  const open = pr.state === "OPEN";
  const write = canWrite(facts);
  const closedWhy = pr.state === "MERGED" ? "It is already merged" : "It is closed";
  const needOpen = (verdict: Verdict): Verdict => (open ? verdict : no(closedWhy));
  const review = (): Verdict => {
    if (!open) return no(closedWhy);
    if (viewer.isAuthor) return no("GitHub doesn't let you approve or request changes on your own pull request");
    if (pr.isDraft) return no("It is a draft; mark it ready for review first");
    return yes;
  };
  const conflicting = pr.mergeable === "CONFLICTING" || pr.mergeStateStatus === "DIRTY";
  const merge = (): Verdict => {
    if (!open) return no(closedWhy);
    if (pr.isDraft) return no("It is a draft; mark it ready for review first");
    if (!write) return no("You need write access to merge");
    if (repo.mergeMethods.length === 0) return no("The repository allows no merge method");
    const blocker = mergeBlocker(pr);
    return blocker ? no(blocker) : yes;
  };
  return {
    comment: pr.locked && !write ? no("The conversation is locked") : yes,
    approve: review(),
    request_changes: review(),
    review_comment: needOpen(yes),
    line_comment: needOpen(pr.locked && !write ? no("The conversation is locked") : yes),
    submit_review: facts.pendingReview ? needOpen(yes) : no("You have no pending review"),
    discard_review: facts.pendingReview ? yes : no("You have no pending review"),
    dismiss: !write ? no("You need write access to dismiss reviews") : facts.latestReviews.some((r) => r.state === "APPROVED" || r.state === "CHANGES_REQUESTED") ? needOpen(yes) : no("There is no approval or change request to dismiss"),
    merge: merge(),
    admin_merge: !open
      ? no(closedWhy)
      : pr.isDraft
        ? no("It is a draft; mark it ready for review first")
        : !viewer.canAdminMerge
          ? no("You can't bypass this branch's rules (admin merge needs admin rights and a protected branch)")
          : conflicting
            ? no("It has merge conflicts with the base branch")
            : yes,
    auto_merge: !open
      ? no(closedWhy)
      : pr.autoMergeMethod
        ? no("Auto-merge is already on")
        : !repo.autoMergeAllowed
          ? no("Auto-merge is turned off for this repository")
          : viewer.canEnableAutoMerge
            ? yes
            : no(pr.isDraft ? "It is a draft; mark it ready for review first" : "GitHub won't enable auto-merge here (it may already be mergeable, or you lack write access)"),
    auto_off: pr.autoMergeMethod ? (viewer.canDisableAutoMerge ? needOpen(yes) : no("You can't turn off auto-merge here")) : no("Auto-merge is off"),
    update_branch: !open
      ? no(closedWhy)
      : conflicting
        ? no("It has conflicts; resolve them on GitHub or locally")
        : viewer.canUpdateBranch
          ? yes
          : pr.mergeStateStatus === "BEHIND"
            ? no("You can't push to this branch")
            : no("The branch is up to date with the base branch (or the repo doesn't offer updating it)"),
    ready: !open ? no(closedWhy) : !pr.isDraft ? no("It is already ready for review") : viewer.canUpdate ? yes : no("You can't edit this pull request"),
    to_draft: !open ? no(closedWhy) : pr.isDraft ? no("It is already a draft") : viewer.canUpdate ? yes : no("You can't edit this pull request"),
    close: !open ? no(closedWhy) : viewer.canClose ? yes : no("You can't close this pull request"),
    reopen: pr.state !== "CLOSED" ? no(pr.state === "MERGED" ? "A merged pull request can't be reopened" : "It is open") : viewer.canReopen ? yes : no("You can't reopen this pull request"),
    edit: viewer.canUpdate ? yes : no("You can't edit this pull request"),
    assignees: viewer.canAssign ? yes : no("You can't assign people here"),
    reviewers: viewer.canUpdate && open ? yes : no(open ? "You can't request reviews here" : closedWhy),
    labels: viewer.canLabel ? yes : no("You can't label this pull request"),
    rerun_failed: !write ? no("You need write access to re-run checks") : failedRunIds(facts.checks).length ? yes : no("No failed GitHub Actions runs"),
  };
}

// The rule that guards an operation.
export function opAction(op: PrOp): ActionName | null {
  switch (op.kind) {
    case "comment":
      return "comment";
    case "review":
      return op.event === "APPROVE" ? "approve" : op.event === "REQUEST_CHANGES" ? "request_changes" : "review_comment";
    case "line_comment":
      return "line_comment";
    case "reply":
    case "resolve":
      return null;
    case "discard_review":
    case "delete_pending_comment":
      return "discard_review";
    case "dismiss":
      return "dismiss";
    case "merge":
      return op.mode === "admin" ? "admin_merge" : op.mode === "auto" ? "auto_merge" : "merge";
    case "auto_off":
    case "update_branch":
    case "ready":
    case "to_draft":
    case "close":
    case "reopen":
    case "rerun_failed":
      return op.kind;
    case "edit":
      return "edit";
  }
}

// Conversation-only operations go straight through; anything else changes GitHub and is shown
// as a command that needs a second tap.
export function needsConfirmation(op: PrOp): boolean {
  return !["comment", "line_comment", "reply", "resolve", "delete_pending_comment"].includes(op.kind);
}

export function defaultMergeMethod(repo: PrPage["repo"]): MergeMethod {
  return repo.mergeMethods.includes(repo.defaultMethod) ? repo.defaultMethod : (repo.mergeMethods[0] ?? "squash");
}

// ---- The Pull requests list ----

export type PrGroup = "review" | "draft" | "approved" | "failing" | "mine";

export const GROUP_TITLES: Record<PrGroup, string> = {
  review: "Needs my review",
  draft: "Draft",
  approved: "Approved",
  failing: "Failing checks",
  mine: "Reviewed, waiting on the agent",
};

export const GROUP_ORDER: PrGroup[] = ["review", "draft", "approved", "failing", "mine"];

export function prGroup(row: PrListRow): PrGroup {
  if (row.isDraft) return "draft";
  // An explicit request for my review comes first, failing checks or not.
  if (row.reviewRequested && !row.viewerIsAuthor) return "review";
  if (row.checks.failed > 0) return "failing";
  if (row.reviewDecision === "APPROVED") return "approved";
  // Approved by me, or I already asked for changes: the ball is in the agent's court.
  if (!row.viewerIsAuthor && (row.viewerReview === "APPROVED" || row.viewerReview === "CHANGES_REQUESTED") && !row.reviewRequested) return "mine";
  return "review";
}

export function groupPrs(rows: PrListRow[]): { group: PrGroup; title: string; rows: PrListRow[] }[] {
  const byGroup = new Map<PrGroup, PrListRow[]>();
  for (const row of rows) byGroup.set(prGroup(row), [...(byGroup.get(prGroup(row)) ?? []), row]);
  return GROUP_ORDER.filter((group) => byGroup.has(group)).map((group) => ({
    group,
    title: GROUP_TITLES[group],
    rows: byGroup.get(group)!.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt)),
  }));
}

export function needsReviewCount(rows: PrListRow[]): number {
  return rows.filter((row) => prGroup(row) === "review").length;
}

export type ReviewTone = "success" | "danger" | "warning" | "muted";

// The review state shown on a list row and a chip: the viewer's part first, then GitHub's decision.
export function reviewState(row: Pick<PrListRow, "isDraft" | "reviewDecision" | "viewerReview" | "reviewRequested" | "viewerIsAuthor">): { label: string; tone: ReviewTone } {
  if (row.isDraft) return { label: "Draft", tone: "muted" };
  if (row.reviewRequested) return { label: "Your review requested", tone: "warning" };
  if (row.reviewDecision === "CHANGES_REQUESTED") return { label: row.viewerReview === "CHANGES_REQUESTED" ? "You requested changes" : "Changes requested", tone: "danger" };
  if (row.reviewDecision === "APPROVED") return { label: "Approved", tone: "success" };
  if (row.viewerReview === "APPROVED") return { label: "You approved", tone: "success" };
  if (row.viewerIsAuthor) return { label: "Yours, awaiting review", tone: "muted" };
  return { label: "Awaiting review", tone: "warning" };
}
