import assert from "node:assert/strict";
import { test } from "node:test";
import { readyState, keysForTopics, resyncKeys } from "./live-topics.ts";

test("inbox refreshes the list and the badge of that source only", () => {
  assert.deepEqual(keysForTopics(["inbox"], "srv_a"), [
    ["multica", "srv_a", "inbox-list"],
    ["multica", "srv_a", "inbox-count"],
  ]);
});

test("runs refresh the board, inbox rows and agents, without duplicates", () => {
  assert.deepEqual(keysForTopics(["runs", "issues", "inbox"], "srv_a"), [
    ["multica", "srv_a", "issues"],
    ["multica", "srv_a", "inbox-list"],
    ["multica", "srv_a", "agents"],
    ["multica", "srv_a", "workdirs"],
    ["multica", "srv_a", "workdir"],
    ["multica", "srv_a", "inbox-count"],
  ]);
});

test("a ticket topic refreshes that ticket, its conversation and its activity", () => {
  assert.deepEqual(keysForTopics(["issue:abc"], "srv_b"), [
    ["multica", "srv_b", "issue", "abc"],
    ["multica", "srv_b", "comments", "abc"],
    ["multica", "srv_b", "activity", "abc"],
  ]);
});

test("unknown and malformed topics are ignored", () => {
  assert.deepEqual(keysForTopics(["issue:", "later", ""], "srv_a"), []);
});

test("a resync covers every ticket of the source", () => {
  const keys = resyncKeys("srv_a");
  assert.ok(keys.every((key) => key[0] === "multica" && key[1] === "srv_a"));
  assert.ok(keys.some((key) => key.length === 3 && key[2] === "issue"));
});

test("a reconnected stream drops the old error unless the new one reported its own", () => {
  const stuck = { live: false, error: "multica inbox list failed: timeout" };
  assert.deepEqual(readyState(stuck, false), { live: true, error: null });
  assert.deepEqual(readyState(stuck, true), { live: true, error: "multica inbox list failed: timeout" });
});

test("chat topics refresh the chat lists and the one chat", () => {
  assert.deepEqual(keysForTopics(["chats", "chat:c1"], "srv_a"), [
    ["multica", "srv_a", "chats"],
    ["multica", "srv_a", "chat", "c1"],
  ]);
  assert.deepEqual(keysForTopics(["chat:"], "srv_a"), []);
  assert.ok(resyncKeys("srv_a").some((key) => key[2] === "chat"));
});

test("the prs topic refreshes that source's Pull requests list (SWE-1465)", () => {
  assert.deepEqual(keysForTopics(["prs"], "a"), [["multica", "a", "pr-list"]]);
});
