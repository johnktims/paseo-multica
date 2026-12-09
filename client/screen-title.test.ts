import assert from "node:assert/strict";
import { test } from "node:test";
import { issueScreenTitle, titleKey } from "./screen-title.ts";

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
});
