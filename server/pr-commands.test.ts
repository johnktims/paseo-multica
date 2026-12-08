import assert from "node:assert/strict";
import { test } from "node:test";
import { facts } from "../shared/pr-test-facts.ts";
import { doneMessage, opCommands } from "./pr-commands.ts";
import { displayCommand } from "./pr-refs.ts";

const base = (over: Parameters<typeof facts>[0] = {}) => ({ ...facts(over), threads: [{ id: "T1", path: "a.ts", line: 3, startLine: null, originalLine: 3, originalStartLine: null, side: "RIGHT" as const, isResolved: false, isOutdated: false, canReply: true, canResolve: true, canUnresolve: false, comments: [] }] });
const show = (commands: string[][]) => commands.map(displayCommand);

test("gh subcommands for reviews, merges, branch updates, drafts and closing", () => {
  const f = base({ viewer: { canAdminMerge: true, canEnableAutoMerge: true, canUpdateBranch: true }, pr: { mergeStateStatus: "BEHIND" } });
  assert.deepEqual(show(opCommands(f, { kind: "comment", body: " hi " })), ["gh pr comment 1 --repo o/r --body hi"]);
  assert.deepEqual(show(opCommands(f, { kind: "review", event: "APPROVE", body: "" })), ["gh pr review 1 --repo o/r --approve"]);
  assert.deepEqual(show(opCommands(f, { kind: "review", event: "REQUEST_CHANGES", body: "Fix it" })), ["gh pr review 1 --repo o/r --request-changes --body 'Fix it'"]);
  assert.throws(() => opCommands(f, { kind: "review", event: "REQUEST_CHANGES", body: " " }), /needs to change/);
  assert.deepEqual(show(opCommands(f, { kind: "merge", method: "rebase", mode: "admin", deleteBranch: true })), ["gh pr merge 1 --repo o/r --rebase --admin --delete-branch --match-head-commit abc1234"]);
  assert.deepEqual(show(opCommands(f, { kind: "merge", method: "squash", mode: "auto", deleteBranch: false })), ["gh pr merge 1 --repo o/r --squash --auto --match-head-commit abc1234"]);
  assert.throws(() => opCommands(f, { kind: "merge", method: "squash", mode: "now", deleteBranch: false }), /behind/);
  assert.throws(() => opCommands(f, { kind: "merge", method: "merge", mode: "admin", deleteBranch: false }), /doesn't allow merge/);
  assert.deepEqual(show(opCommands(f, { kind: "update_branch", rebase: false })), ["gh pr update-branch 1 --repo o/r"]);
  assert.deepEqual(show(opCommands(f, { kind: "to_draft" })), ["gh pr ready 1 --repo o/r --undo"]);
  assert.throws(() => opCommands(f, { kind: "ready" }), /already ready/);
  assert.deepEqual(show(opCommands(f, { kind: "close", deleteBranch: true, comment: "dup" })), ["gh pr close 1 --repo o/r --comment dup --delete-branch"]);
  assert.throws(() => opCommands(f, { kind: "reopen" }), /open/);
  assert.deepEqual(show(opCommands(base({ pr: { autoMergeMethod: "squash" }, viewer: { canDisableAutoMerge: true } }), { kind: "auto_off" })), ["gh pr merge 1 --repo o/r --disable-auto"]);
});

test("edit only sends what changed and refuses the author as reviewer", () => {
  const f = base();
  const none = { title: null, body: null, addAssignees: [], removeAssignees: [], addReviewers: [], removeReviewers: [], addLabels: [], removeLabels: [] };
  assert.throws(() => opCommands(f, { kind: "edit", ...none }), /Nothing changed/);
  assert.throws(() => opCommands(f, { kind: "edit", ...none, title: "T" }), /Nothing changed/);
  assert.deepEqual(show(opCommands(f, { kind: "edit", ...none, title: "New", addAssignees: ["a"], removeAssignees: ["b"], addReviewers: ["c"], addLabels: ["bug"], removeLabels: ["ui"] })), [
    "gh pr edit 1 --repo o/r --title New --add-assignee a --remove-assignee b --add-reviewer c --add-label bug --remove-label ui",
  ]);
  assert.throws(() => opCommands(f, { kind: "edit", ...none, addReviewers: ["bot"] }), /author/);
  assert.throws(() => opCommands(base({ viewer: { canLabel: false } }), { kind: "edit", ...none, addLabels: ["x"] }), /label/);
});

test("GraphQL mutations for inline comments, ranges, the pending review, threads and dismissals", () => {
  const f = base({ latestReviews: [{ id: "R9", author: "x", state: "APPROVED" }] });
  const now = opCommands(f, { kind: "line_comment", path: "a.ts", side: "RIGHT", line: 5, startLine: 3, body: "range", pending: false })[0];
  assert.equal(now[0], "api");
  assert.match(now[3], /^query=mutation CommentNow/);
  assert.deepEqual(now.slice(4), ["-f", "pr=PR_1", "-f", "sha=abc1234", "-f", "path=a.ts", "-F", "line=5", "-f", "side=RIGHT", "-F", "startLine=3", "-f", "startSide=RIGHT", "-f", "body=range"]);
  const single = opCommands(f, { kind: "line_comment", path: "a.ts", side: "LEFT", line: 5, startLine: null, body: "x", pending: true })[0];
  assert.match(single[3], /mutation StartReview/);
  assert.ok(single.includes("startLine=null") && single.includes("startSide=null"));
  const queued = opCommands({ ...f, pendingReview: { id: "P1", comments: 1 } }, { kind: "line_comment", path: "a.ts", side: "RIGHT", line: 5, startLine: null, body: "x", pending: true })[0];
  assert.match(queued[3], /mutation QueueComment/);
  assert.ok(queued.includes("review=P1"));
  assert.throws(() => opCommands(f, { kind: "line_comment", path: "a.ts", side: "RIGHT", line: 5, startLine: 6, body: "x", pending: false }), /start above/);
  assert.match(opCommands(f, { kind: "reply", threadId: "T1", body: "ok" })[0][3], /mutation Reply/);
  assert.throws(() => opCommands(f, { kind: "reply", threadId: "T2", body: "ok" }), /gone/);
  assert.match(opCommands(f, { kind: "resolve", threadId: "T1", resolved: true })[0][3], /mutation Resolve/);
  assert.throws(() => opCommands(f, { kind: "resolve", threadId: "T1", resolved: false }), /can't unresolve/);
  assert.match(opCommands(f, { kind: "dismiss", reviewId: "R9", message: "stale" })[0][3], /mutation DismissReview/);
  assert.throws(() => opCommands(f, { kind: "dismiss", reviewId: "R9", message: "" }), /why/);
  const submit = opCommands({ ...f, pendingReview: { id: "P1", comments: 2 } }, { kind: "review", event: "REQUEST_CHANGES", body: "" })[0];
  assert.match(submit[3], /mutation SubmitReview/);
  assert.ok(submit.includes("event=REQUEST_CHANGES"));
  // GitHub's read lagged behind a new pending review: the client's id still submits it.
  const lagged = opCommands(f, { kind: "review", event: "COMMENT", body: "", pendingReviewId: "P2" })[0];
  assert.match(lagged[3], /mutation SubmitReview/);
  assert.ok(lagged.includes("review=P2"));
  assert.throws(() => opCommands(f, { kind: "discard_review" }), /no pending review/);
});

test("re-run makes one command per failed workflow run", () => {
  const checks = [
    { name: "a", result: "failed" as const, url: null, jobId: 1, runId: 10 },
    { name: "b", result: "failed" as const, url: null, jobId: 2, runId: 10 },
    { name: "c", result: "failed" as const, url: null, jobId: 3, runId: 11 },
    { name: "d", result: "passed" as const, url: null, jobId: 4, runId: 12 },
  ];
  assert.deepEqual(show(opCommands(base({ checks }), { kind: "rerun_failed" })), ["gh run rerun 10 --failed --repo o/r", "gh run rerun 11 --failed --repo o/r"]);
  assert.equal(doneMessage({ kind: "merge", method: "squash", mode: "auto", deleteBranch: false }), "Auto-merge is on.");
});
