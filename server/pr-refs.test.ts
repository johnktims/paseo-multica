import assert from "node:assert/strict";
import { test } from "node:test";
import { displayCommand, extractPrRefs, summarizeChecks } from "./pr-refs.ts";

test("finds every PR URL across texts, deduplicated in first-seen order", () => {
  const refs = extractPrRefs([
    "PR is up: https://github.com/acme/app/pull/12. Also see https://github.com/acme/infra/pull/7",
    "updated https://github.com/acme/app/pull/12/files and https://github.com/acme/app/pull/13",
    null,
  ]);
  assert.deepEqual(refs.map((r) => `${r.owner}/${r.name}#${r.number}`), ["acme/app#12", "acme/infra#7", "acme/app#13"]);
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

