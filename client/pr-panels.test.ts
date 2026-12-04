import assert from "node:assert/strict";
import { test } from "node:test";
import type { PrSummary } from "../shared/contracts.ts";
import { availablePanels } from "./pr-panels.ts";

const pr = (overrides: Partial<PrSummary>): PrSummary => ({
  repo: "acme/app", number: 1, title: "t", url: "u", state: "OPEN", isDraft: false, additions: 0, deletions: 0, changedFiles: 0,
  reviewDecision: null, mergeStateStatus: null, checks: { passed: 0, skipped: 0, failed: 0, pending: 0 }, canAdminMerge: false,
  canEnableAutoMerge: false, canDisableAutoMerge: false, autoMergeOn: false, mergeMethod: "squash", headSha: "x", error: null, ...overrides,
});

test("admin merge and auto-merge only appear when GitHub allows them", () => {
  assert.deepEqual(availablePanels(pr({}), true), ["agent", "comment", "approve", "changes", "to_draft"]);
  assert.deepEqual(availablePanels(pr({ canAdminMerge: true, canEnableAutoMerge: true }), false), ["comment", "approve", "changes", "admin_merge", "auto_on", "to_draft"]);
});

test("a merged or closed PR only offers comments and messages to the agent", () => {
  assert.deepEqual(availablePanels(pr({ state: "MERGED", canAdminMerge: true }), true), ["comment", "agent"]);
});

test("a draft offers Ready for review instead of review and merge actions", () => {
  assert.deepEqual(availablePanels(pr({ isDraft: true, canAdminMerge: true }), true), ["agent", "comment", "ready"]);
});
