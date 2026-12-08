import assert from "node:assert/strict";
import { test } from "node:test";
import type { PrListRow, PrPage } from "./contracts.ts";
import { availability, defaultMergeMethod, groupPrs, mergeBlocker, needsConfirmation, needsReviewCount, opAction } from "./pr-rules.ts";

export function facts(over: { pr?: Partial<PrPage["pr"]>; viewer?: Partial<PrPage["viewer"]>; repo?: Partial<PrPage["repo"]>; pendingReview?: PrPage["pendingReview"]; checks?: PrPage["checks"]; latestReviews?: PrPage["latestReviews"] } = {}) {
  return {
    pr: {
      id: "PR_1", repo: "o/r", number: 1, title: "T", body: "", url: "https://github.com/o/r/pull/1", state: "OPEN" as const, isDraft: false, locked: false, author: "bot",
      headRef: "h", baseRef: "main", headSha: "abc1234", additions: 1, deletions: 1, changedFiles: 1, reviewDecision: "REVIEW_REQUIRED", mergeable: "MERGEABLE",
      mergeStateStatus: "CLEAN", autoMergeMethod: null, assignees: [], labels: [], reviewRequests: [], createdAt: "", updatedAt: "", ...over.pr,
    },
    viewer: {
      login: "me", permission: "WRITE", isAuthor: false, canAdminMerge: false, canEnableAutoMerge: false, canDisableAutoMerge: false, canUpdate: true,
      canUpdateBranch: false, canClose: true, canReopen: false, canAssign: true, canLabel: true, ...over.viewer,
    },
    repo: { mergeMethods: ["squash" as const, "rebase" as const], defaultMethod: "squash" as const, deleteBranchOnMerge: false, autoMergeAllowed: true, ...over.repo },
    pendingReview: over.pendingReview ?? null,
    checks: over.checks ?? [],
    latestReviews: over.latestReviews ?? [],
  };
}

test("a clean PR: review and merge, nothing to update, no admin merge without the right", () => {
  const v = availability(facts());
  assert.equal(v.approve.ok, true);
  assert.equal(v.merge.ok, true);
  assert.equal(v.admin_merge.ok, false);
  assert.match(v.admin_merge.reason!, /admin/);
  assert.match(v.update_branch.reason!, /up to date/);
  assert.equal(v.ready.ok, false);
  assert.equal(v.to_draft.ok, true);
  assert.match(v.rerun_failed.reason!, /No failed/);
  assert.match(v.submit_review.reason!, /no pending review/);
});

test("your own PR can't be approved; a draft can't be reviewed or merged until it is ready", () => {
  assert.match(availability(facts({ viewer: { isAuthor: true } })).approve.reason!, /your own/);
  const draft = availability(facts({ pr: { isDraft: true, mergeStateStatus: "DRAFT" }, viewer: { canAdminMerge: true } }));
  assert.match(draft.approve.reason!, /draft/);
  assert.match(draft.merge.reason!, /draft/);
  assert.match(draft.admin_merge.reason!, /draft/);
  assert.equal(draft.ready.ok, true);
  assert.equal(draft.to_draft.ok, false);
});

test("merge blockers explain themselves; admin merge gets past rules but not conflicts", () => {
  assert.match(mergeBlocker(facts({ pr: { mergeStateStatus: "BEHIND" } }).pr)!, /behind/);
  assert.match(mergeBlocker(facts({ pr: { mergeStateStatus: "BLOCKED" } }).pr)!, /Required/);
  assert.match(mergeBlocker(facts({ pr: { mergeStateStatus: "UNKNOWN", mergeable: "UNKNOWN" } }).pr)!, /still working/);
  const behind = availability(facts({ pr: { mergeStateStatus: "BEHIND" }, viewer: { canUpdateBranch: true, canAdminMerge: true } }));
  assert.equal(behind.update_branch.ok, true);
  assert.equal(behind.admin_merge.ok, true);
  const conflict = availability(facts({ pr: { mergeable: "CONFLICTING", mergeStateStatus: "DIRTY" }, viewer: { canAdminMerge: true, canUpdateBranch: true } }));
  assert.match(conflict.merge.reason!, /conflicts/);
  assert.match(conflict.admin_merge.reason!, /conflicts/);
  assert.match(conflict.update_branch.reason!, /conflicts/);
  assert.match(availability(facts({ viewer: { permission: "READ" } })).merge.reason!, /write access/);
  assert.match(availability(facts({ repo: { mergeMethods: [] } })).merge.reason!, /no merge method/);
});

test("auto-merge on and off follow GitHub's flags and the repo setting", () => {
  assert.equal(availability(facts({ pr: { mergeStateStatus: "BLOCKED" }, viewer: { canEnableAutoMerge: true } })).auto_merge.ok, true);
  assert.match(availability(facts({ viewer: { canEnableAutoMerge: true }, repo: { autoMergeAllowed: false } })).auto_merge.reason!, /turned off/);
  const on = availability(facts({ pr: { autoMergeMethod: "squash" }, viewer: { canDisableAutoMerge: true } }));
  assert.match(on.auto_merge.reason!, /already on/);
  assert.equal(on.auto_off.ok, true);
});

test("closed and merged PRs only allow what still makes sense", () => {
  const closed = availability(facts({ pr: { state: "CLOSED" }, viewer: { canReopen: true } }));
  assert.equal(closed.reopen.ok, true);
  assert.equal(closed.comment.ok, true);
  assert.match(closed.merge.reason!, /closed/);
  const merged = availability(facts({ pr: { state: "MERGED" } }));
  assert.match(merged.reopen.reason!, /merged/);
  assert.match(merged.close.reason!, /merged/);
});

test("dismiss, re-run and the pending review", () => {
  const v = availability(facts({ latestReviews: [{ id: "R1", author: "x", state: "APPROVED" }], checks: [{ name: "t", result: "failed", url: null, jobId: 1, runId: 5 }], pendingReview: { id: "P", comments: 2 } }));
  assert.equal(v.dismiss.ok, true);
  assert.equal(v.rerun_failed.ok, true);
  assert.equal(v.submit_review.ok, true);
  assert.equal(v.discard_review.ok, true);
  assert.match(availability(facts({ viewer: { permission: "TRIAGE" }, latestReviews: [{ id: "R1", author: "x", state: "APPROVED" }] })).dismiss.reason!, /write access/);
});

test("operations map to rules; only conversation goes without a second tap", () => {
  assert.equal(opAction({ kind: "merge", method: "squash", mode: "admin", deleteBranch: false }), "admin_merge");
  assert.equal(opAction({ kind: "review", event: "REQUEST_CHANGES", body: "x" }), "request_changes");
  assert.equal(needsConfirmation({ kind: "comment", body: "x" }), false);
  assert.equal(needsConfirmation({ kind: "reply", threadId: "T", body: "x" }), false);
  assert.equal(needsConfirmation({ kind: "line_comment", path: "a", side: "RIGHT", line: 1, startLine: null, body: "x", pending: true }), false);
  assert.equal(needsConfirmation({ kind: "review", event: "APPROVE", body: "" }), true);
  assert.equal(needsConfirmation({ kind: "update_branch", rebase: false }), true);
  assert.equal(defaultMergeMethod({ mergeMethods: ["rebase"], defaultMethod: "squash", deleteBranchOnMerge: false, autoMergeAllowed: true }), "rebase");
});

const row = (over: Partial<PrListRow>): PrListRow => ({
  issueId: "i", identifier: "LUM-1", ticketTitle: "t", repo: "o/r", number: 1, title: "PR", url: "", author: "bot", isDraft: false, additions: 1, deletions: 0, changedFiles: 1,
  checks: { passed: 1, skipped: 0, failed: 0, pending: 0 }, reviewDecision: "REVIEW_REQUIRED", viewerReview: null, viewerIsAuthor: false, reviewRequested: false, mergeStateStatus: "BLOCKED", updatedAt: "2026-01-01T00:00:00Z", ...over,
});

test("the list groups into needs my review, draft, approved, failing checks, then reviewed", () => {
  const rows = [
    row({ number: 1 }),
    row({ number: 2, isDraft: true, checks: { passed: 0, skipped: 0, failed: 1, pending: 0 } }),
    row({ number: 3, reviewDecision: "APPROVED" }),
    row({ number: 4, checks: { passed: 0, skipped: 0, failed: 2, pending: 0 }, reviewDecision: "APPROVED" }),
    row({ number: 5, viewerReview: "CHANGES_REQUESTED" }),
    row({ number: 6, viewerReview: "CHANGES_REQUESTED", reviewRequested: true, updatedAt: "2026-02-01T00:00:00Z" }),
  ];
  const groups = groupPrs(rows);
  assert.deepEqual(groups.map((g) => [g.group, g.rows.map((r) => r.number)]), [["review", [6, 1]], ["draft", [2]], ["approved", [3]], ["failing", [4]], ["mine", [5]]]);
  assert.equal(needsReviewCount(rows), 2);
});
