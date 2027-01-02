import assert from "node:assert/strict";
import { test } from "node:test";
import { boardScreenTitle, issueScreenTitle, sectionTitle, titleKey } from "./screen-title.ts";

const plain = { moved: false, inboxList: false };

test("a ticket opened from the inbox is titled Inbox, so archiving in place never leaves a stale key", () => {
  const params = { issueId: "i6", scope: "inbox-ticket", identifier: "LUM-6", title: "Rank exact titles first" };
  assert.equal(issueScreenTitle(params, { moved: false, inboxList: true }), "Inbox");
  assert.equal(titleKey(params), undefined);
});

test("a phone ticket from a list names the list; older links keep KEY · title", () => {
  assert.equal(issueScreenTitle({ issueId: "i1", scope: "all", identifier: "LUM-1", title: "Retry", list: "Issues" }, plain), "Issues");
  assert.equal(titleKey({ issueId: "i1", identifier: "LUM-1", list: "Issues" }), undefined);
  assert.equal(issueScreenTitle({ issueId: "i1", scope: "all", identifier: "LUM-1", title: "Retry" }, plain), "LUM-1 · Retry");
  assert.equal(issueScreenTitle({ issueId: "i1", scope: "all", identifier: "LUM-1" }, plain), "LUM-1");
  assert.equal(titleKey({ issueId: "i1", identifier: "LUM-1" }), "LUM-1");
  assert.equal(issueScreenTitle({ issueId: "i1" }, plain), "Ticket");
});

test("moved screens and the inbox list keep their titles", () => {
  assert.equal(issueScreenTitle({ issueId: "i1", list: "Issues" }, { moved: true, inboxList: false }), "Multica");
  assert.equal(issueScreenTitle({ scope: "inbox-list" }, { moved: false, inboxList: true }), "Inbox");
  // A ticket the sidebar put in the workspace names itself.
  assert.equal(issueScreenTitle({ issueId: "i1", scope: "inbox-ticket", identifier: "LUM-1", title: "Retry" }, { moved: false, inboxList: true, inboxInSidebar: true }), "LUM-1 · Retry");
});

// Issue #154: every phone section was titled "Multica" (only Search named itself).
test("a phone's board screen names its section", () => {
  const title = (params: Record<string, string>) => boardScreenTitle(params, { moved: false });
  assert.equal(title({}), "Inbox");
  assert.equal(title({ section: "navigation" }), "Multica");
  assert.equal(title({ section: "inbox" }), "Inbox");
  assert.equal(title({ view: "inbox" }), "Inbox");
  assert.equal(title({ section: "working" }), "Working");
  assert.equal(title({ section: "agents" }), "Agents");
  assert.equal(title({ section: "prs" }), "Pull requests");
  assert.equal(title({ section: "search" }), "Search");
  assert.equal(title({ section: "chat" }), "Chat");
  assert.equal(title({ section: "board" }), "Issues");
  assert.equal(title({ section: "board", entry: "mine" }), "Issues");
  assert.equal(title({ boardView: "mine" }), "Issues");
  assert.equal(title({ section: "my-issues" }), "Issues");
  assert.equal(title({ section: "board", entry: "all" }), "Issues");
  assert.equal(boardScreenTitle({ section: "inbox" }, { moved: true }), "Multica");
  assert.equal(boardScreenTitle({ section: "inbox" }, { moved: true, shown: "agents" }), "Multica");
  // A ticket opened from a section names it.
  assert.equal(sectionTitle("working"), "Working");
});

test("a screen asked for the Inbox is titled Multica while the sidebar holds the Inbox", () => {
  assert.equal(boardScreenTitle({ section: "inbox" }, { moved: false, inboxInSidebar: true }), "Multica");
  assert.equal(boardScreenTitle({ section: "inbox" }, { moved: false, inboxInSidebar: false }), "Inbox");
  assert.equal(boardScreenTitle({ section: "prs" }, { moved: false, inboxInSidebar: true }), "Pull requests");
  assert.equal(boardScreenTitle({ section: "inbox" }, { moved: false, inboxInSidebar: true, shown: "inbox" }), "Multica");
  assert.equal(boardScreenTitle({ section: "inbox" }, { moved: false, inboxInSidebar: true, shown: "board" }), "Issues");
  assert.equal(issueScreenTitle({ scope: "inbox-list" }, { moved: false, inboxList: true, inboxInSidebar: true }), "Multica");
  assert.equal(issueScreenTitle({ scope: "inbox-list" }, { moved: false, inboxList: true }), "Inbox");
  // A ticket the sidebar put in the workspace names itself.
  assert.equal(issueScreenTitle({ issueId: "i1", scope: "inbox-ticket", identifier: "LUM-1", title: "Retry" }, { moved: false, inboxList: true, inboxInSidebar: true }), "LUM-1 · Retry");
});
