import assert from "node:assert/strict";
import { test } from "node:test";
import { clearDrafts, hasDraft, prDraftKey, readDraft, requestDraftFocus, ticketDraftPrefix, watchDraft, watchDraftFocus, writeDraft } from "./drafts.ts";

test("an unsent comment is kept per ticket until it is cleared, and another copy can see it waits", () => {
  const prefix = ticketDraftPrefix("host-b", "i1");
  assert.equal(hasDraft(prefix), false);
  writeDraft(`${prefix}reply-1`, "half a reply");
  assert.equal(hasDraft(prefix), true);
  assert.equal(hasDraft(ticketDraftPrefix("host-a", "i1")), false);
  assert.equal(readDraft(`${prefix}reply-1`), "half a reply");
  writeDraft(`${prefix}reply-1`, "");
  assert.equal(hasDraft(prefix), false);
});

test("a pull request's draft is keyed by its source and number", () => {
  const key = prDraftKey("host-b", "acme/web", 7);
  writeDraft(key, { body: "nit" });
  assert.deepEqual(readDraft(key), { body: "nit" });
  assert.equal(readDraft(prDraftKey("host-a", "acme/web", 7)), undefined);
  writeDraft(key, null);
  assert.equal(readDraft(key), undefined);
});

// Issue #157: the outbox's Edit asks the box keeping the draft for the focus; only that box hears it.
test("a focus request reaches the box of that draft only, until it stops watching", () => {
  const heard: string[] = [];
  const stopA = watchDraftFocus("ticket:host-a::i1:", () => heard.push("a"));
  const stopB = watchDraftFocus("ticket:host-a::i2:", () => heard.push("b"));
  requestDraftFocus("ticket:host-a::i1:");
  stopA();
  requestDraftFocus("ticket:host-a::i1:");
  stopB();
  assert.deepEqual(heard, ["a"]);
});

test("clearing a prefix drops only the drafts under it, telling their watchers", () => {
  writeDraft("ticket-picker:h:1:query:labels", "secu");
  writeDraft("ticket-picker:h:1:query:parent", "glossary");
  writeDraft("ticket-picker:h:1:editing", "labels");
  const told: unknown[] = [];
  const stop = watchDraft("ticket-picker:h:1:query:labels", (value) => told.push(value));
  clearDrafts("ticket-picker:h:1:query:");
  stop();
  assert.equal(readDraft("ticket-picker:h:1:query:labels"), undefined);
  assert.equal(readDraft("ticket-picker:h:1:query:parent"), undefined);
  assert.equal(readDraft("ticket-picker:h:1:editing"), "labels");
  assert.deepEqual(told, [null]);
  writeDraft("ticket-picker:h:1:editing", null);
});
