import assert from "node:assert/strict";
import { test } from "node:test";
import { forgetPane, homeId, isTop, narrowOpens, recallPane, rememberPane, screenMounted, screenUnmounted } from "./screen-top.ts";

test("the screen on top: opened screens stack, a flip's remounts keep their place, Back takes one off", () => {
  const board = homeId("h1", { section: "board" });
  const inbox = homeId("h1", { section: "inbox", at: "1" });
  const ticket = homeId("h1", { issueId: "t1", scope: "all" });
  screenMounted(board, 0);
  screenMounted(inbox, 0);
  screenMounted(ticket, 0);
  assert.equal(isTop(ticket), true);
  // A flip: the homes unmount and mount again (the ticket screen doesn't); the ticket stays on top,
  // even when a busy device takes a while to mount them again.
  screenUnmounted(board, true, 1_000);
  screenUnmounted(inbox, true, 1_000);
  screenMounted(board, 2_500);
  screenMounted(inbox, 2_500);
  assert.equal(isTop(ticket), true);
  assert.equal(isTop(inbox), false);
  // Back outside a flip: the inbox under it is on top.
  screenUnmounted(ticket, false, 10_000);
  assert.equal(isTop(inbox), true);
  // A screen a narrowing home opens is new to the stack: on top. Back from it during the flip: it
  // never mounts again, so it doesn't count, and the inbox is on top.
  const opened = homeId("h1", { issueId: "t2", scope: "inbox-ticket" });
  screenMounted(opened, 20_000);
  assert.equal(isTop(opened), true);
  screenUnmounted(opened, true, 20_650);
  assert.equal(isTop(inbox), true);
  // Opened again later, it goes on top, not back to its old place.
  screenMounted(homeId("h1", { section: "prs" }), 22_000);
  screenMounted(opened, 30_000);
  assert.equal(isTop(opened), true);
  for (const id of [opened, homeId("h1", { section: "prs" }), inbox, board]) screenUnmounted(id, false, 40_000);
});

test("a pane, once a narrow home has read it, isn't opened again", () => {
  const home = homeId("h1", { section: "board" });
  rememberPane(home, { section: "board", ticket: { issueId: "t1" }, pr: null });
  assert.deepEqual(recallPane(home), { section: "board", ticket: { issueId: "t1" }, pr: null });
  forgetPane(home);
  assert.equal(recallPane(home), null);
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
  // A phone's Chat screen, widened, shows the board beside its panel: nothing to open.
  assert.deepEqual(narrowOpens({ section: "board", opened: "board", ticket: null, pr: null }, "chat"), []);
  assert.deepEqual(narrowOpens({ section: "prs", opened: "board", ticket: null, pr: null }, "chat"), [{ kind: "section", section: "prs" }]);
});
