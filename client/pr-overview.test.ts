import assert from "node:assert/strict";
import { test } from "node:test";
import type { PrPage } from "../shared/contracts.ts";
import { facts } from "../shared/pr-test-facts.ts";
import { overview } from "./pr-overview.ts";

const check = (result: "passed" | "failed" | "pending" | "skipped") => ({ name: result, result, url: null, jobId: null });
const thread = (isResolved: boolean) => ({ isResolved });
function page(over: Parameters<typeof facts>[0] = {}, threads: { isResolved: boolean }[] = []): PrPage {
  return { ...facts(over), threads, reviews: [], comments: [], files: [], truncated: false } as unknown as PrPage;
}
const summary = (p: PrPage) => overview(p).map((item) => `${item.tone}:${item.id}:${item.text}`);

test("conflicts, failing checks and a requested review come before what is fine", () => {
  const p = page({ pr: { mergeable: "CONFLICTING", mergeStateStatus: "DIRTY", reviewRequests: ["me"], reviewDecision: "REVIEW_REQUIRED" }, checks: [check("passed"), check("failed")] }, [thread(false), thread(true)]);
  assert.deepEqual(summary(p), [
    "problem:merge:Conflicts with main",
    "problem:checks:1 of 2 checks failed",
    "problem:review:Your review is requested",
    "waiting:threads:1 unresolved thread",
  ]);
});

test("a clean approved pull request says so, in order of worry", () => {
  const p = page({ pr: { reviewDecision: "APPROVED" }, checks: [check("passed"), check("skipped")] });
  assert.deepEqual(summary(p), ["ok:merge:Ready to merge", "ok:checks:All 2 checks passed", "ok:review:Approved"]);
});

test("running checks, a draft and a branch behind wait; changes requested is a problem", () => {
  assert.deepEqual(summary(page({ pr: { isDraft: true, reviewDecision: null }, checks: [check("pending")] })), ["waiting:merge:Draft", "waiting:checks:1 of 1 check still running"]);
  assert.deepEqual(summary(page({ pr: { mergeStateStatus: "BEHIND", reviewDecision: "CHANGES_REQUESTED", reviewRequests: ["me"] }, viewer: { isAuthor: true } })), ["problem:review:Changes requested", "waiting:merge:Behind main"]);
});

test("an unfinished review of yours is listed; closed and merged pull requests list nothing", () => {
  assert.ok(summary(page({ pendingReview: { id: "r", comments: 2 } })).includes("waiting:pending:Your review is unfinished (2 comments)"));
  assert.deepEqual(overview(page({ pr: { state: "MERGED" } })), []);
  assert.deepEqual(overview(page({ pr: { state: "CLOSED" } })), []);
});

test("rows that have more to show name their tab", () => {
  const p = page({ pr: { reviewDecision: "APPROVED" }, checks: [check("failed")] }, [thread(false)]);
  assert.deepEqual(overview(p).filter((i) => i.tab).map((i) => [i.id, i.tab]), [["checks", "checks"], ["threads", "files"]]);
});
