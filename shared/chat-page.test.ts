import assert from "node:assert/strict";
import { test } from "node:test";
import { chipText, titleLine, withPage, type ChatPage } from "./chat-page.ts";

const issue: ChatPage = { kind: "issue", id: "id-1", label: "LUM-1", title: "Retry failed card payments", source: "h1" };
const pr: ChatPage = { kind: "pr", id: "acme/web#101", label: "acme/web#101", title: "Add retries", url: "https://github.com/acme/web/pull/101", source: "h1" };

test("a ticket goes ahead of the message as Multica's mention", () => {
  assert.equal(withPage("why?", issue, { source: "h1", local: false }), "[LUM-1](mention://issue/id-1)\n\nwhy?");
  assert.equal(withPage("why?", { ...issue, label: "A(1)" }, { source: "h1", local: false }), "[A\\(1\\)](mention://issue/id-1)\n\nwhy?");
});

test("a pull request is a link after the message", () => {
  assert.equal(withPage("why?", pr, { source: "h1", local: false }), "why?\n\n[acme/web#101](https://github.com/acme/web/pull/101)");
});

test("a local chat or another host gets the key and title as text", () => {
  assert.equal(withPage("why?", issue, { source: "h1", local: true }), 'Context: LUM-1 "Retry failed card payments"\n\nwhy?');
  assert.equal(withPage("why?", issue, { source: "h2", local: false }), 'Context: LUM-1 "Retry failed card payments"\n\nwhy?');
  assert.equal(withPage("why?", null, { source: "h1", local: false }), "why?");
});

test("the chat is named from what was written, not the context", () => {
  assert.equal(titleLine("[LUM-1](mention://issue/id-1)\n\nwhy slow?"), "why slow?");
  assert.equal(titleLine('Context: LUM-1 "x"\n\nwhy slow?'), "why slow?");
  assert.equal(titleLine("[LUM-1](mention://issue/id-1)"), "[LUM-1](mention://issue/id-1)");
  assert.equal(chipText(issue), "LUM-1 · Retry failed card payments");
});
