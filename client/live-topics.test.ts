import assert from "node:assert/strict";
import { test } from "node:test";
import { keysForTopics } from "./live-topics.ts";

test("inbox refreshes the list and the badge", () => {
  assert.deepEqual(keysForTopics(["inbox"]), [
    ["multica", "inbox-list"],
    ["multica", "inbox-count"],
  ]);
});

test("runs refresh the board, inbox rows and agents, without duplicates", () => {
  assert.deepEqual(keysForTopics(["runs", "issues", "inbox"]), [
    ["multica", "issues"],
    ["multica", "inbox-list"],
    ["multica", "agents"],
    ["multica", "inbox-count"],
  ]);
});

test("a ticket topic refreshes that ticket and its conversation", () => {
  assert.deepEqual(keysForTopics(["issue:abc"]), [
    ["multica", "issue", "abc"],
    ["multica", "comments", "abc"],
  ]);
});

test("unknown and malformed topics are ignored", () => {
  assert.deepEqual(keysForTopics(["issue:", "later", ""]), []);
});
