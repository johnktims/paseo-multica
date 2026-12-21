import assert from "node:assert/strict";
import { test } from "node:test";
import { homeId, isTop, narrowOpens, screenMounted, screenUnmounted } from "./screen-top.ts";

test("the screen on top: opened screens stack, a flip's remounts keep their place, Back takes one off", () => {
  const board = homeId("h1", { section: "board" });
  const inbox = homeId("h1", { section: "inbox", at: "1" });
  const ticket = homeId("h1", { issueId: "t1", scope: "all" });
  screenMounted(board, false);
  screenMounted(inbox, false);
  screenMounted(ticket, false);
  assert.equal(isTop(ticket), true);
  // A flip: the homes unmount and mount again (the ticket screen doesn't); the ticket stays on top.
  screenUnmounted(board, true);
  screenUnmounted(inbox, true);
  screenMounted(board, true);
  screenMounted(inbox, true);
  assert.equal(isTop(ticket), true);
  assert.equal(isTop(inbox), false);
  // Back: the inbox under it is on top again.
  screenUnmounted(ticket, false);
  assert.equal(isTop(inbox), true);
  // A screen a narrowing home opens mounts during the flip, new to the stack: on top.
  const opened = homeId("h1", { issueId: "t2", scope: "inbox-ticket" });
  screenMounted(opened, true);
  assert.equal(isTop(opened), true);
  screenUnmounted(opened, false);
  screenUnmounted(inbox, false);
  screenUnmounted(board, false);
});

test("a screen's id doesn't depend on the order of its params", () => {
  assert.equal(homeId("h1", { a: "1", b: "2" }), homeId("h1", { b: "2", a: "1" }));
  assert.notEqual(homeId("h1", { a: "1" }), homeId("h2", { a: "1" }));
});

test("what a phone opens for a wide home's pane", () => {
  const ticket = { issueId: "t1" };
  const pr = { repo: "r", number: 1 };
  assert.deepEqual(narrowOpens(null, "board"), []);
  // The section it was opened on, nothing over it: nothing to open.
  assert.deepEqual(narrowOpens({ section: "board", ticket: null, pr: null }, "board"), []);
  // Another section, then the ticket over it, then its pull request over that.
  assert.deepEqual(narrowOpens({ section: "prs", ticket, pr }, "inbox"), [
    { kind: "section", section: "prs" },
    { kind: "ticket", ticket },
    { kind: "pr", pr },
  ]);
  // The Inbox's own pane, only while the Inbox shows; Chat is the sheet, not a section to open.
  assert.deepEqual(narrowOpens({ section: "inbox", ticket: null, pr: null, inbox: ticket }, "inbox"), [{ kind: "inbox", ticket }]);
  assert.deepEqual(narrowOpens({ section: "board", ticket: null, pr: null, inbox: ticket }, "board"), []);
  assert.deepEqual(narrowOpens({ section: "chat", ticket: null, pr: null }, "board"), []);
});
