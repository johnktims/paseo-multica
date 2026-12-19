import assert from "node:assert/strict";
import { test } from "node:test";
import { EMPTY_FIELDS, claimsOpen, closeNewIssue, hasNewIssueContent, openNewIssue, readNewIssueFields, readNewIssueOpen, writeNewIssueFields } from "./new-issue-draft.ts";

test("an open form is kept outside its component, with what it was opened for", () => {
  assert.equal(readNewIssueOpen("t1"), undefined);
  openNewIssue("t1", "t1:board", { category: "todo" }, 2);
  assert.deepEqual(readNewIssueOpen("t1"), { slot: "t1:board", meta: { category: "todo" }, restored: false, owner: 2 });
  closeNewIssue("t1");
  assert.equal(readNewIssueOpen("t1"), undefined);
});

test("typed fields survive the form closing and come back on the next open, marked restored", () => {
  openNewIssue("t2", "t2:slot", null);
  writeNewIssueFields("t2:slot", { ...EMPTY_FIELDS, title: "Half a title", priority: "high", focus: "title" });
  closeNewIssue("t2");
  assert.equal(readNewIssueFields("t2:slot")?.title, "Half a title");
  openNewIssue("t2", "t2:slot", null);
  assert.equal(readNewIssueOpen("t2")?.restored, true);
  assert.equal(readNewIssueFields("t2:slot")?.priority, "high");
});

test("Create and Discard clear the fields; an untouched form leaves nothing", () => {
  openNewIssue("t3", "t3:slot", null);
  writeNewIssueFields("t3:slot", { ...EMPTY_FIELDS, prompt: "Fix the thing" });
  closeNewIssue("t3", { discard: true });
  assert.equal(readNewIssueFields("t3:slot"), undefined);
  openNewIssue("t3", "t3:slot", null);
  writeNewIssueFields("t3:slot", { ...EMPTY_FIELDS, title: "  ", priority: "low" });
  closeNewIssue("t3");
  assert.equal(readNewIssueFields("t3:slot"), undefined);
});

test("sites and slots are independent", () => {
  openNewIssue("t4a", "t4:a", null);
  openNewIssue("t4b", "t4:b", null);
  writeNewIssueFields("t4:a", { ...EMPTY_FIELDS, title: "A" });
  assert.equal(readNewIssueFields("t4:b"), undefined);
  closeNewIssue("t4a");
  assert.notEqual(readNewIssueOpen("t4b"), undefined);
  assert.equal(hasNewIssueContent(readNewIssueFields("t4:a")), true);
  closeNewIssue("t4b");
});

test("one mounted instance draws the form; a new one takes over when the owner is gone", () => {
  const open = { slot: "s", meta: null, restored: false };
  assert.equal(claimsOpen(null, 1, new Set([1])), "no");
  assert.equal(claimsOpen(open, 1, new Set([1])), "takes");
  assert.equal(claimsOpen({ ...open, owner: 1 }, 1, new Set([1, 2])), "owns");
  assert.equal(claimsOpen({ ...open, owner: 1 }, 2, new Set([1, 2])), "no");
  assert.equal(claimsOpen({ ...open, owner: 1 }, 2, new Set([2])), "takes");
});
