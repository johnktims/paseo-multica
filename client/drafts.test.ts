import assert from "node:assert/strict";
import { test } from "node:test";
import { hasDraft, prDraftKey, readDraft, ticketDraftPrefix, writeDraft } from "./drafts.ts";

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
