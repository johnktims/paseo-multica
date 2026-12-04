import assert from "node:assert/strict";
import { test } from "node:test";
import { displayCommand, extractPrRefs, prActionArgs, prCommentArgs, summarizeChecks } from "./pr-refs.ts";

test("finds every PR URL across texts, deduplicated in first-seen order", () => {
  const refs = extractPrRefs([
    "PR is up: https://github.com/acme/app/pull/12. Also see https://github.com/acme/infra/pull/7",
    "updated https://github.com/acme/app/pull/12/files and https://github.com/acme/app/pull/13",
    null,
  ]);
  assert.deepEqual(refs.map((r) => `${r.owner}/${r.name}#${r.number}`), ["acme/app#12", "acme/infra#7", "acme/app#13"]);
});

const pr = { repo: "acme/app", number: 12, headSha: "abc123", isDraft: false, canAdminMerge: true, canEnableAutoMerge: false, canDisableAutoMerge: true, mergeMethod: "squash" };

test("builds the gh command for each review action and refuses what GitHub won't allow", () => {
  assert.deepEqual(prActionArgs(pr, "approve", ""), ["pr", "review", "12", "--repo", "acme/app", "--approve"]);
  assert.deepEqual(prActionArgs(pr, "admin_merge", ""), ["pr", "merge", "12", "--repo", "acme/app", "--admin", "--squash"]);
  assert.throws(() => prActionArgs(pr, "changes", "  "), /needs a comment/);
  assert.throws(() => prActionArgs(pr, "auto_on", ""), /can't be enabled/);
  assert.throws(() => prActionArgs({ ...pr, canAdminMerge: false }, "admin_merge", ""), /can't admin merge/);
});

test("builds top-level and inline PR comments against the head commit", () => {
  assert.deepEqual(prCommentArgs(pr, { kind: "top" }, "looks good"), ["pr", "comment", "12", "--repo", "acme/app", "--body", "looks good"]);
  assert.deepEqual(prCommentArgs(pr, { kind: "inline", path: "src/a.ts", line: 4 }, "nit"), [
    "api", "-X", "POST", "repos/acme/app/pulls/12/comments", "-f", "body=nit", "-f", "commit_id=abc123", "-f", "path=src/a.ts", "-F", "line=4", "-f", "side=RIGHT",
  ]);
  assert.throws(() => prCommentArgs(pr, { kind: "top" }, " "), /Write a comment/);
});

test("shows the exact command with shell quoting", () => {
  assert.equal(displayCommand(["pr", "comment", "12", "--body", "it's fine"]), "gh pr comment 12 --body 'it'\\''s fine'");
});

test("summarizes check runs and status contexts into passed, skipped, failed, and pending", () => {
  const summary = summarizeChecks([
    { __typename: "CheckRun", name: "build", status: "COMPLETED", conclusion: "SUCCESS" },
    { __typename: "CheckRun", name: "lint", status: "COMPLETED", conclusion: "FAILURE" },
    { __typename: "CheckRun", name: "e2e", status: "IN_PROGRESS", conclusion: null },
    { __typename: "CheckRun", name: "docs", status: "COMPLETED", conclusion: "SKIPPED" },
    { __typename: "StatusContext", context: "ci/legacy", state: "PENDING" },
  ]);
  assert.deepEqual(
    { passed: summary.passed, skipped: summary.skipped, failed: summary.failed, pending: summary.pending },
    { passed: 1, skipped: 1, failed: 1, pending: 2 },
  );
  assert.equal(summary.checks.find((c) => c.name === "docs")?.result, "skipped");
  assert.deepEqual(summary.checks.find((c) => c.name === "lint"), { name: "lint", result: "failed", url: null, jobId: null });
});

test("marks a draft ready for review, or converts a PR back to draft", () => {
  assert.deepEqual(prActionArgs({ ...pr, isDraft: true }, "ready", ""), ["pr", "ready", "12", "--repo", "acme/app"]);
  assert.deepEqual(prActionArgs({ ...pr, isDraft: false }, "to_draft", ""), ["pr", "ready", "12", "--repo", "acme/app", "--undo"]);
  assert.throws(() => prActionArgs({ ...pr, isDraft: false }, "ready", ""), /already ready/);
  assert.throws(() => prActionArgs({ ...pr, isDraft: true }, "to_draft", ""), /already a draft/);
});
