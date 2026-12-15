import assert from "node:assert/strict";
import { test } from "node:test";
import type { ChatMessage } from "./contracts.ts";
import { queuedChatActions, queuedChatNote } from "./queued-chat.ts";

const message = (id: string, extra: Partial<ChatMessage> = {}): ChatMessage => ({ id, fromAgent: false, content: id, at: "2026-01-01T00:00:00Z", failure: null, elapsedMs: null, queued: true, ...extra });

test("each of your waiting messages gets Edit and Cancel; the arrow only on the next in line, where the host can promise the reply", () => {
  const messages = [message("sent", { queued: false }), message("reply", { fromAgent: true, queued: false }), message("q1"), message("q2")];
  const actions = queuedChatActions(messages, { steer: true });
  assert.deepEqual([...actions.keys()], ["q1", "q2"]);
  // On Multica an edit is sent again at the end: only the last one waiting keeps its place.
  assert.deepEqual(actions.get("q1"), { steer: true, edit: false, cancel: true, last: false });
  // Behind another, a steered message could join a later reply: no arrow.
  assert.deepEqual(actions.get("q2"), { steer: false, edit: true, cancel: true, last: true });
  assert.equal(queuedChatActions(messages, { steer: false }).get("q1")?.steer, false);
  // A Local connection changes it where it waits: every one can be edited.
  assert.deepEqual(queuedChatActions(messages, { steer: true }, true).get("q1"), { steer: true, edit: true, cancel: true, last: false });
});

test("a host from before has no buttons; a message with files can only be cancelled", () => {
  assert.equal(queuedChatActions([message("q1")], undefined).size, 0);
  const files = queuedChatActions([message("q1", { files: [{ id: "f", name: "a.png", kind: "image", url: null, placed: false } as never] })], { steer: true });
  assert.deepEqual(files.get("q1"), { steer: false, edit: false, cancel: true, last: true });
});

test("the line after the arrow says what happened", () => {
  assert.equal(queuedChatNote("steered", "Builder"), "Added to the current reply");
  assert.equal(queuedChatNote("ended", "Builder"), "The reply ended first; Builder answers this in a reply of its own");
  assert.equal(queuedChatNote("queued", "Builder"), queuedChatNote("ended", "Builder"));
  assert.equal(queuedChatNote("unsupported", "Builder"), "This reply can't take added messages; Builder answers this after it");
  assert.equal(queuedChatNote("started", "Builder"), "Builder has already started on this");
  assert.equal(queuedChatNote("gone", "Builder"), "This message isn't waiting any more");
  assert.equal(queuedChatNote("later", "Builder"), "A newer message arrived, so this can't be changed in place");
  assert.equal(queuedChatNote("moved", "Builder"), "Edited. A message sent meanwhile now comes before it");
  for (const quiet of ["edited", "withdrawn", "unsent"] as const) assert.equal(queuedChatNote(quiet, "Builder"), null);
});

test("Edit keeps the page a message was sent with and changes the words after it", async () => {
  const { splitPage } = await import("./queued-chat.ts");
  assert.deepEqual(splitPage("[LUM-1](mention://issue/abc)\n\nCheck the logs"), ["[LUM-1](mention://issue/abc)\n\n", "Check the logs"]);
  assert.deepEqual(splitPage("Check [LUM-1](mention://issue/abc) first"), ["", "Check [LUM-1](mention://issue/abc) first"]);
  assert.deepEqual(splitPage("Plain"), ["", "Plain"]);
});
