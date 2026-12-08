import assert from "node:assert/strict";
import { test } from "node:test";
import { diffTopics, type Snapshot } from "./diff.ts";

function snapshot(change: Partial<Snapshot> = {}): Snapshot {
  return {
    inboxCount: 2,
    inbox: [
      { id: "n1", issueId: "i1", read: false },
      { id: "n2", issueId: "i2", read: false },
      { id: "n3", issueId: "i3", read: true },
    ],
    active: ["i1", "i4"],
    updated: { i5: "2026-12-01T10:00:00Z" },
    ...change,
  };
}

test("the first snapshot announces nothing", () => {
  assert.deepEqual(diffTopics(null, snapshot()), []);
});

test("an identical snapshot announces nothing", () => {
  assert.deepEqual(diffTopics(snapshot(), snapshot()), []);
});

test("order of notifications and runs does not matter", () => {
  const next = snapshot({ inbox: [...snapshot().inbox].reverse(), active: ["i4", "i1"] });
  assert.deepEqual(diffTopics(snapshot(), next), []);
});

test("a new notification announces the inbox and its ticket", () => {
  const next = snapshot({ inboxCount: 3, inbox: [...snapshot().inbox, { id: "n4", issueId: "i9", read: false }] });
  assert.deepEqual(diffTopics(snapshot(), next), ["inbox", "issue:i9"]);
});

test("a notification without a ticket only announces the inbox", () => {
  const next = snapshot({ inbox: [...snapshot().inbox, { id: "n4", issueId: null, read: false }] });
  assert.deepEqual(diffTopics(snapshot(), next), ["inbox"]);
});

test("reading a notification, or the count alone changing, announces the inbox only", () => {
  const inbox = snapshot().inbox.map((item) => (item.id === "n1" ? { ...item, read: true } : item));
  assert.deepEqual(diffTopics(snapshot(), snapshot({ inbox })), ["inbox"]);
  assert.deepEqual(diffTopics(snapshot(), snapshot({ inboxCount: 1 })), ["inbox"]);
});

test("a notification leaving (archived or snoozed elsewhere) announces the inbox", () => {
  assert.deepEqual(diffTopics(snapshot(), snapshot({ inbox: snapshot().inbox.slice(1) })), ["inbox"]);
});

test("a run starting or finishing announces runs and both tickets", () => {
  assert.deepEqual(diffTopics(snapshot(), snapshot({ active: ["i4", "i7"] })), ["issue:i1", "issue:i7", "runs"]);
});

test("a ticket updated in the window announces issues and that ticket, once", () => {
  const first = snapshot({ updated: { i5: "2026-12-01T10:00:00Z", i6: "2026-12-01T10:05:00Z" } });
  assert.deepEqual(diffTopics(snapshot(), first), ["issue:i6", "issues"]);
  assert.deepEqual(diffTopics(first, first), []);
  const again = snapshot({ updated: { i6: "2026-12-01T10:06:00Z" } });
  assert.deepEqual(diffTopics(first, again), ["issue:i6", "issues"]);
});

test("a ticket leaving the update window announces nothing", () => {
  assert.deepEqual(diffTopics(snapshot(), snapshot({ updated: {} })), []);
});

test("a ticket going from queued to running announces its run change", () => {
  const before = snapshot({ running: ["i1"] });
  assert.deepEqual(diffTopics(before, snapshot({ running: ["i1", "i4"] })), ["issue:i4", "runs"]);
  assert.deepEqual(diffTopics(before, snapshot({ running: ["i1"] })), []);
});
