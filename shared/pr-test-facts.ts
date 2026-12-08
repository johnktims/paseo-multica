// A PrPage-shaped fact set for tests, with overrides.
import type { PrPage } from "./contracts.ts";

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
