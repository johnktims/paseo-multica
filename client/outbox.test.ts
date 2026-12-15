import assert from "node:assert/strict";
import { test } from "node:test";
import {
  editedDraft,
  enqueue,
  entriesFor,
  failureText,
  isHoldMessage,
  markHeld,
  heldBy,
  markFailed,
  markPrDone,
  markSending,
  markSent,
  markWaiting,
  merge,
  newOutboxId,
  prune,
  readyToSend,
  remove,
  retry,
  sendInput,
  chatSendInput,
  chatLane,
  SENT_KEEP_MS,
  statusLine,
  type NewEntry,
  type OutboxEntry,
} from "./outbox.ts";
import { outboxSettings } from "../shared/contracts.ts";

const T0 = new Date(Date.UTC(2026, 0, 1, 12, 0, 0));
const at = (seconds: number) => new Date(T0.getTime() + seconds * 1000);

function entry(id: string, issueId = "i1", extra: Partial<NewEntry> = {}): NewEntry {
  return { id, source: "host-a:", issueId, identifier: "LUM-1", parentId: null, content: `text ${id}`, draftKey: `ticket:host-a::${issueId}:`, ...extra };
}

function queue(...entries: NewEntry[]): OutboxEntry[] {
  return entries.reduce<OutboxEntry[]>((list, next, index) => enqueue(list, next, at(index)), []);
}

// The runner, as client/outbox-store.ts drives it, with sends resolved by the test.
function step(entries: OutboxEntry[], inFlight: Set<string>) {
  const ready = readyToSend(entries, inFlight);
  for (const item of ready) {
    entries = markSending(entries, item.id);
    inFlight.add(item.id);
  }
  return { entries, started: ready.map((item) => item.id) };
}

test("five comments go out strictly in order, one at a time per ticket", () => {
  let entries = queue(entry("a"), entry("b"), entry("c"), entry("d"), entry("e"));
  const inFlight = new Set<string>();
  const order: string[] = [];
  for (let round = 0; round < 10 && entries.some((item) => item.status !== "sent"); round++) {
    const started = step(entries, inFlight);
    entries = started.entries;
    assert.ok(started.started.length <= 1, "never two at once on one ticket");
    for (const id of started.started) {
      order.push(id);
      inFlight.delete(id);
      entries = markSent(entries, id, `c-${id}`, at(10));
    }
  }
  assert.deepEqual(order, ["a", "b", "c", "d", "e"]);
});

test("tickets are separate lanes: one slow ticket doesn't hold another", () => {
  let entries = queue(entry("a", "i1"), entry("b", "i1"), entry("x", "i2"));
  const inFlight = new Set<string>();
  const first = step(entries, inFlight);
  assert.deepEqual(first.started, ["a", "x"]);
  entries = first.entries;
  // `a` is still in flight: nothing else on i1 starts.
  assert.deepEqual(readyToSend(entries, inFlight), []);
});

test("a failure keeps the text and holds the entries behind it, in order, until retried", () => {
  let entries = queue(entry("a"), entry("b"), entry("c"));
  const inFlight = new Set<string>();
  entries = step(entries, inFlight).entries;
  inFlight.delete("a");
  entries = markFailed(entries, "a", "Request failed: multica issue comment add failed: could not reach the server requestType=plugin.rpc.invoke.request code=handler_error", "ticket");
  const failed = entries.find((item) => item.id === "a")!;
  assert.equal(failed.status, "failed");
  assert.equal(failed.content, "text a");
  assert.equal(failed.error, "could not reach the server");
  assert.deepEqual(readyToSend(entries, inFlight), [], "b and c wait");
  assert.equal(heldBy(entries, "b")?.id, "a");
  assert.equal(heldBy(entries, "c")?.id, "a");
  assert.equal(statusLine(entries[1]!, heldBy(entries, "b"), true), "Waiting: the comment above wasn't sent");
  assert.equal(statusLine(failed, null, true), "Not sent · could not reach the server");
  entries = retry(entries, "a");
  assert.deepEqual(readyToSend(entries, inFlight).map((item) => item.id), ["a"]);
  // Discarding the failed one instead lets the next go.
  entries = remove(markFailed(entries, "a", "boom", "ticket"), "a");
  assert.deepEqual(readyToSend(entries, inFlight).map((item) => item.id), ["b"]);
});

test("a retry tells the server the entry may already be posted, under the same key", () => {
  let entries = queue(entry("abcdefgh-1"));
  entries = markSending(entries, "abcdefgh-1");
  assert.deepEqual(sendInput(entries[0]!), { issueId: "i1", content: "text abcdefgh-1", parentId: null, clientId: "abcdefgh-1", retry: false, since: at(0).toISOString() });
  entries = markFailed(entries, "abcdefgh-1", "No answer within 45 seconds", "ticket");
  entries = markSending(retry(entries, "abcdefgh-1"), "abcdefgh-1");
  assert.equal(sendInput(entries[0]!).retry, true);
  assert.equal(sendInput(entries[0]!).clientId, "abcdefgh-1");
});

test("an entry left sending by a reload is sent again; one in flight is not", () => {
  let entries = markSending(queue(entry("a"), entry("b")), "a");
  assert.deepEqual(readyToSend(entries, new Set(["a"])), []);
  // After a reload nothing is in flight: `a` goes again (as a retry), `b` still waits for it.
  const ready = readyToSend(entries, new Set());
  assert.deepEqual(ready.map((item) => item.id), ["a"]);
  entries = markSending(entries, "a");
  assert.equal(sendInput(entries[0]!).retry, true);
});

test("a host that isn't connected puts the entry back to waiting without a failure", () => {
  const entries = markWaiting(markSending(queue(entry("a")), "a"), "a");
  assert.equal(entries[0]!.status, "queued");
  assert.equal(entries[0]!.error, null);
  assert.equal(statusLine(entries[0]!, null, false), "Waiting for the host to connect");
});

test("a sent entry stays until the ticket's comments include it, then goes; never shown twice", () => {
  let entries = markSent(queue(entry("a"), entry("b")), "a", "c-1", at(5));
  assert.equal(prune(entries, new Set(), at(6).getTime()), entries, "kept while the comment isn't loaded");
  entries = prune(entries, new Set(["c-1"]), at(6).getTime());
  assert.deepEqual(entries.map((item) => item.id), ["b"]);
  // One nobody looks at goes after a while.
  const stale = markSent(queue(entry("x")), "x", "c-9", at(0));
  assert.deepEqual(prune(stale, new Set(), at(0).getTime() + SENT_KEEP_MS + 1), []);
});

test("a pull request entry posts on the PR first, then the ticket, and says which step failed", () => {
  let entries = queue(entry("a", "i1", { pr: { repo: "lumen-demo/checkout-web", number: 101, body: "Cover the decline path." } }));
  entries = markSending(entries, "a");
  assert.equal(statusLine(entries[0]!, null, true), "Posting on the pull request…");
  entries = markFailed(entries, "a", "gh: network", "pr");
  assert.equal(statusLine(entries[0]!, null, true), "Not posted on the pull request · gh: network");
  entries = markPrDone(markSending(retry(entries, "a"), "a"), "a");
  assert.equal(statusLine(entries[0]!, null, true), "Sending…");
  entries = markFailed(entries, "a", "timeout", "ticket");
  assert.equal(statusLine(entries[0]!, null, true), "Posted on the pull request; not sent to the ticket · timeout");
  // Retry leaves the PR step done: only the ticket comment is left.
  assert.equal(retry(entries, "a")[0]!.pr?.done, true);
});

test("an entry being sent can't be discarded; the same id is never queued twice", () => {
  let entries = markSending(queue(entry("a")), "a");
  assert.equal(remove(entries, "a").length, 1);
  entries = enqueue(entries, entry("a"));
  assert.equal(entries.length, 1);
});

test("saved and in-session outboxes merge: the session wins, removed entries stay removed", () => {
  const saved = queue(entry("a"), entry("b"), entry("c"));
  const session = [markSent(saved, "a", "c-1")[0]!];
  const merged = merge(session, saved, new Set(["c"]));
  assert.deepEqual(merged.map((item) => [item.id, item.status]), [["a", "sent"], ["b", "queued"]]);
  assert.equal(merge(saved, [], new Set()), saved);
});

test("the outbox survives a save and a load through the device settings", () => {
  let entries = queue(entry("a"), entry("b", "i1", { parentId: "c-root" }), entry("p", "i2", { pr: { repo: "o/r", number: 7, body: "Hi" } }));
  entries = markFailed(markSending(entries, "a"), "a", "boom", "ticket");
  entries = markSending(entries, "p");
  const loaded = outboxSettings.schema.parse(JSON.parse(JSON.stringify({ entries }))).entries;
  assert.deepEqual(loaded, entries);
  // A damaged save loads as an empty outbox rather than breaking the app.
  assert.deepEqual(outboxSettings.schema.parse({ entries: [{ id: 1 }] }).entries, []);
  assert.deepEqual(entriesFor(loaded, "host-a:", "i2").map((item) => item.id), ["p"]);
});

test("outbox ids are valid idempotency keys and differ", () => {
  const ids = new Set(Array.from({ length: 200 }, () => newOutboxId()));
  assert.equal(ids.size, 200);
  for (const id of ids) assert.match(id, /^[A-Za-z0-9_-]{8,64}$/);
});

test("failure text drops the wrapping", () => {
  assert.equal(failureText("Plugin RPC timed out: multica.multica.comment.add"), "Plugin RPC timed out: multica.multica.comment.add");
  assert.equal(failureText("Request failed: multica issue comment add failed: issue not found requestType=plugin.rpc.invoke.request code=handler_error"), "issue not found");
  assert.equal(failureText(""), "Unknown error");
});

test("a local agent that is still working holds the comment, with the reason, and it goes again later", () => {
  let entries = queue(entry("a"), entry("b"));
  entries = markSending(entries, "a");
  const message = "Request failed: Waiting: Fake agent is still working; this goes once it finishes requestType=plugin.rpc.invoke.request code=handler_error";
  assert.equal(isHoldMessage(message), true);
  assert.equal(isHoldMessage("Request failed: boom"), false);
  entries = markHeld(entries, "a", message);
  const held = entries.find((item) => item.id === "a")!;
  assert.equal(held.status, "queued");
  assert.equal(statusLine(held, null, true), "Waiting: Fake agent is still working; this goes once it finishes");
  // Still first in line: the next comment waits behind it.
  assert.deepEqual(readyToSend(entries, new Set()).map((item) => item.id), ["a"]);
});

// Issue #157: Edit on a chat message sent with the page behind the chat puts back what was typed, with
// the page as the composer's chip, not the mention it was sent as; a comment gets its text back.
test("Edit gives back the typed text and the page a chat message went with, after anything typed since", () => {
  const page = { kind: "issue" as const, id: "issue-1", label: "LUM-1", title: "Retry timeouts", source: "host-a:" };
  const [sent] = queue(entry("c1", "chat:chat-1", { content: "[LUM-1](mention://issue/issue-1)\n\nIs this done?", context: { text: "Is this done?", page } }));
  assert.deepEqual(sent!.context, { text: "Is this done?", page });
  assert.deepEqual(editedDraft(sent!, ""), { text: "Is this done?", page });
  assert.deepEqual(editedDraft(sent!, "And then  \n"), { text: "And then\n\nIs this done?", page });
  const [comment] = queue(entry("c2"));
  assert.deepEqual(editedDraft(comment!, ""), { text: "text c2", page: null });
  const saved = outboxSettings.schema.parse({ entries: [sent] });
  assert.deepEqual(saved.entries[0]!.context, { text: "Is this done?", page });
});

test("images (SWE-1658): kept on the entry and named by id in the send, for comments and chat", () => {
  const file = { id: "up-1-0000000000000000", name: "shot.png", contentType: "image/png", size: 68 };
  const [comment] = enqueue([], { id: "img-entry-1", source: "s", issueId: "i1", identifier: null, parentId: null, content: "", draftKey: "d", files: [file] }, new Date(0));
  assert.deepEqual(comment!.files, [file]);
  assert.deepEqual(sendInput(comment!).files, [file.id]);
  const [plain] = enqueue([], { id: "img-entry-2", source: "s", issueId: "i1", identifier: null, parentId: null, content: "hi", draftKey: "d" }, new Date(0));
  assert.equal("files" in sendInput(plain!), false);
  const [chat] = enqueue([], { id: "img-entry-3", source: "s", issueId: chatLane("c1"), identifier: null, parentId: null, content: "", draftKey: "d", files: [file] }, new Date(0));
  assert.deepEqual(chatSendInput(chat!).files, [file.id]);
  assert.equal(statusLine({ ...comment!, status: "sending" }, null, true), "Sending with 1 image…");
});
