import assert from "node:assert/strict";
import { test } from "node:test";
import { availability } from "../shared/pr-rules.ts";
import { facts } from "../shared/pr-test-facts.ts";
import { dismissableReviewIds, editOp, filterOptions, initialChoice, mergeButtonLabel, mergeModes, pastReviewers, toggle } from "./pr-action-logic.ts";

test("merge modes: plain merge first, then auto-merge, then admin; reasons kept for the rest", () => {
  const clean = mergeModes(availability(facts()));
  assert.equal(clean.preferred, "now");
  assert.deepEqual(
    clean.choices.map((c) => c.mode),
    ["now", "auto", "admin"],
  );
  const blocked = mergeModes(availability(facts({ pr: { mergeStateStatus: "BLOCKED" }, viewer: { canEnableAutoMerge: true, canAdminMerge: true } })));
  assert.equal(blocked.preferred, "auto");
  assert.match(blocked.choices[0].verdict.reason!, /Required reviews/);
  const adminOnly = mergeModes(availability(facts({ pr: { mergeStateStatus: "BLOCKED" }, viewer: { canAdminMerge: true } })));
  assert.equal(adminOnly.preferred, "admin");
  assert.equal(mergeModes(availability(facts({ pr: { state: "MERGED" } }))).preferred, null);
});

test("merge button labels name the method and mode", () => {
  assert.equal(mergeButtonLabel("squash", "now"), "Squash and merge");
  assert.equal(mergeButtonLabel("merge", "admin"), "Create a merge commit as admin");
  assert.equal(mergeButtonLabel("rebase", "auto"), "Enable auto-merge (rebase)");
});

test("editOp sends only what changed, and nothing when nothing did", () => {
  const { pr } = facts({ pr: { title: "Old", body: "b", assignees: ["a"], reviewRequests: ["r1"], labels: [{ name: "bug", color: "f00" }] } });
  assert.equal(editOp(pr, initialChoice(pr)), null);
  assert.equal(editOp(pr, { ...initialChoice(pr), title: "  Old " }), null);
  const op = editOp(pr, { title: "New", body: "b", assignees: ["b"], reviewers: [], rerequest: ["r2"], labels: ["bug", "ui"] })!;
  assert.deepEqual(op, {
    kind: "edit",
    title: "New",
    body: null,
    addAssignees: ["b"],
    removeAssignees: ["a"],
    addReviewers: ["r2"],
    removeReviewers: ["r1"],
    addLabels: ["ui"],
    removeLabels: [],
  });
  // Re-requesting someone already requested is a no-op.
  assert.equal(editOp(pr, { ...initialChoice(pr), rerequest: ["r1"] }), null);
});

test("past reviewers exclude the author, the viewer and anyone already requested", () => {
  const latestReviews = [{ id: "1", author: "x", state: "APPROVED" }, { id: "2", author: "y", state: "COMMENTED" }, { id: "3", author: "me", state: "APPROVED" }];
  const page = { ...facts({ pr: { author: "bot", reviewRequests: ["x"] }, latestReviews }), reviews: [...latestReviews, { id: "4", author: "z", state: "DISMISSED" }, { id: "5", author: "w", state: "PENDING" }].map((r) => ({ ...r, body: "", at: "", isViewer: false })) };
  assert.deepEqual(pastReviewers(page), ["y", "z"]);
  assert.deepEqual([...dismissableReviewIds(page)], ["1", "3"]);
});

test("toggle and filterOptions", () => {
  assert.deepEqual(toggle(["a"], "b"), ["a", "b"]);
  assert.deepEqual(toggle(["a", "b"], "a"), ["b"]);
  assert.deepEqual(filterOptions(["alice", "bob", "carol"], ["carol"], ""), ["carol", "alice", "bob"]);
  assert.deepEqual(filterOptions(["alice", "bob", "carol"], ["carol"], "AL"), ["carol", "alice"]);
});
