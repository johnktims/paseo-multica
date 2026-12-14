import { isQuestion } from "../shared/needs-me.ts";
import assert from "node:assert/strict";
import { test } from "node:test";
import { recordId, type PrSummary } from "../shared/contracts.ts";
import type { LocalAgent, TimelineEntry } from "./paseo-api.ts";
import { AGENTS, TIMELINES } from "./paseo-fixtures.ts";
import {
  agentEvent,
  applyAction,
  bulkMarks,
  isRead,
  newestEvent,
  permissionEvent,
  placeOf,
  prEvent,
  pruneMarks,
  pushKindOf,
  type InboxAction,
  type InboxMark,
} from "./local-inbox.ts";
import { commentId, runId, splitTurns } from "./paseo-model.ts";
import { fromThisTurn, skipReason } from "./watch/local-push.ts";
import { localPushMessage } from "./watch/push.ts";

const [finished] = AGENTS as [LocalAgent];
const entry = (seq: number, at: string, turnId: string | undefined, item: TimelineEntry["item"]): TimelineEntry => ({ item, timestamp: at, seqStart: seq, ...(turnId ? { turnId } : {}) });
const turnsOf = (entries: TimelineEntry[]) => splitTurns(entries);
const NOW = Date.parse("2026-03-02T12:00:00.000Z");

test("question: the final answer ends with a question mark, Markdown and quotes aside", () => {
  assert.equal(isQuestion("Done. Should I also update the docs?"), true);
  assert.equal(isQuestion("Should it cover 429s too?**  \n"), true);
  assert.equal(isQuestion('Ship it as "v2?"'), true);
  assert.equal(isQuestion("Is the cache warm? It is now."), false);
  assert.equal(isQuestion("Done."), false);
  assert.equal(isQuestion(""), false);
});

test("finished: the agent's newest answer, its first line, opening at that comment", () => {
  const event = agentEvent(finished, turnsOf(TIMELINES[finished.id]!), "Fake agent")!;
  assert.equal(event.kind, "agent_finished");
  assert.equal(event.id, runId(finished.id, 4));
  assert.ok(recordId.safeParse(event.id).success);
  assert.equal(event.preview, "Fake agent finished: A 429 waits for Retry-After.");
  assert.equal(event.commentId, commentId(finished.id, 6));
  assert.equal(event.at, "2026-03-02T09:04:40.000Z");
  assert.equal(event.headline, "Fake agent finished");
});

test("question, failure, permission and an error with no turn each make their own event", () => {
  const asked = [
    entry(1, "2026-03-02T09:00:00.000Z", "turn-1", { type: "user_message", text: "Add search suggestions." }),
    entry(2, "2026-03-02T09:01:00.000Z", "turn-1", { type: "assistant_message", text: "Added them.\n\nShould they include out-of-stock products?" }),
  ];
  const question = agentEvent(finished, turnsOf(asked), "Fake agent")!;
  assert.equal(question.kind, "agent_question");
  assert.equal(question.preview, "Fake agent asked: Should they include out-of-stock products?");

  const failed = [
    entry(1, "2026-03-02T09:00:00.000Z", "turn-1", { type: "user_message", text: "Fix the flaky tests." }),
    entry(2, "2026-03-02T09:00:30.000Z", "turn-1", { type: "tool_call", name: "shell", status: "failed" }),
    entry(3, "2026-03-02T09:00:31.000Z", undefined, { type: "assistant_message", text: "[System Error] 2 of 20 runs failed\nmore detail" }),
  ];
  const failure = agentEvent({ ...finished, status: "error" }, turnsOf(failed), "Fake agent")!;
  assert.equal(failure.kind, "agent_failed");
  assert.equal(failure.preview, "Fake agent failed: 2 of 20 runs failed");
  assert.equal(failure.commentId, null);

  // A permission it is waiting on comes before anything it did earlier.
  const waiting = { ...finished, status: "running", pendingPermissions: [{ id: "permission-3", title: "Run ./rotate-keys" }], attentionTimestamp: "2026-03-02T11:00:00.000Z" };
  const permission = agentEvent(waiting, turnsOf(TIMELINES[finished.id]!), "Fake agent")!;
  assert.equal(permission.kind, "permission_requested");
  assert.equal(permission.preview, "Fake agent is waiting for permission: Run ./rotate-keys");
  assert.equal(permission.at, "2026-03-02T11:00:00.000Z");
  assert.ok(recordId.safeParse(permission.id).success);
  assert.equal(permissionEvent(finished.id, "Fake agent", { id: "permission-3" }, "x").id, permission.id);

  const broken = agentEvent({ ...finished, status: "error", lastError: "Provider exited", updatedAt: "2026-03-02T10:00:00.000Z" }, [], "Fake agent")!;
  assert.equal(broken.kind, "agent_failed");
  assert.ok(recordId.safeParse(broken.id).success);
  assert.equal(agentEvent({ ...finished, status: "idle" }, [], "Fake agent"), null);
});

test("a turn still running or stopped passes over to the newest one that finished", () => {
  const entries = [
    ...TIMELINES[finished.id]!,
    entry(7, "2026-03-02T09:10:00.000Z", "turn-3", { type: "user_message", text: "And log the retries." }),
    entry(8, "2026-03-02T09:10:05.000Z", "turn-3", { type: "tool_call", name: "shell", status: "running" }),
  ];
  const running = { ...finished, status: "running", activeTurn: { turnId: "turn-3", startedAt: null } };
  assert.equal(agentEvent(running, turnsOf(entries), "Fake agent")!.id, runId(finished.id, 4));
  // The same turn stopped (no answer): still the earlier one.
  assert.equal(agentEvent(finished, turnsOf(entries), "Fake agent")!.id, runId(finished.id, 4));
});

test("a ticket's row is its newest event; a newer one comes in unread even after read or archive", () => {
  const older = { ...permissionEvent("a", "Fake agent", { id: "p1" }, "2026-03-02T09:00:00.000Z") };
  const newer = { ...older, id: "a-t9", at: "2026-03-02T10:00:00.000Z" };
  assert.equal(newestEvent([older, null, newer])!.id, "a-t9");
  assert.equal(newestEvent([]), null);
  const mark: InboxMark = { read: older.id, archived: older.id };
  assert.equal(placeOf(older.id, mark, NOW), "archived");
  assert.equal(isRead(older.id, mark), true);
  assert.equal(placeOf(newer.id, mark, NOW), "inbox");
  assert.equal(isRead(newer.id, mark), false);
});

test("every row action is taken back exactly by its reverse", () => {
  // Starting from a row in the Inbox tab, read or not, with or without stale marks from an older event.
  const starts: (InboxMark | undefined)[] = [undefined, { read: "e1" }, { archived: "e0", read: "e0" }, { snoozed: { event: "e0", until: "2026-03-03T00:00:00.000Z" } }];
  const pairs: [InboxAction, InboxAction][] = [
    ["done", "unarchive"],
    ["snooze", "unsnooze"],
    ["read", "unread"],
  ];
  for (const start of starts) {
    for (const [action, reverse] of pairs) {
      if (action === "read" && isRead("e1", start)) continue;
      const once = applyAction(start, "e1", action, "1h", NOW);
      assert.notDeepEqual([placeOf("e1", once, NOW), isRead("e1", once)], [placeOf("e1", start, NOW), isRead("e1", start)], action);
      const back = applyAction(once, "e1", reverse, null, NOW);
      // The row is where it was and as read as it was (a stale mark from an older event can go).
      assert.deepEqual([placeOf("e1", back, NOW), isRead("e1", back)], [placeOf("e1", start, NOW), isRead("e1", start)], `${action} then ${reverse} from ${JSON.stringify(start)}`);
      if (!start?.archived && !start?.snoozed) assert.deepEqual(back, { ...start });
    }
  }
  // Snooze: out of the Inbox tab until the time, then back as it was (read stays read).
  const snoozed = applyAction({ read: "e1" }, "e1", "snooze", "3h", NOW);
  assert.equal(placeOf("e1", snoozed, NOW + 2 * 3_600_000), "snoozed");
  assert.equal(placeOf("e1", snoozed, NOW + 3 * 3_600_000 + 1), "inbox");
  assert.equal(isRead("e1", snoozed), true);
  assert.throws(() => applyAction(undefined, "e1", "snooze", null, NOW), /needs a time/);
  // A time (issue #151): until then; in the future and within a year, as Multica wants.
  const until = new Date(NOW + 20 * 3_600_000).toISOString();
  assert.deepEqual(applyAction(undefined, "e1", "snooze", until, NOW).snoozed, { event: "e1", until });
  assert.throws(() => applyAction(undefined, "e1", "snooze", new Date(NOW - 1000).toISOString(), NOW), /in the future/);
  assert.throws(() => applyAction(undefined, "e1", "snooze", new Date(NOW + 400 * 86_400_000).toISOString(), NOW), /within a year/);
});

test("bulk actions follow the CLI's rules over the Inbox tab", () => {
  const rows = [
    { ticketId: "a", eventId: "ea", read: true, statusCategory: "in_review" },
    { ticketId: "b", eventId: "eb", read: false, statusCategory: "done" },
  ];
  assert.deepEqual(bulkMarks(rows, {}, "read_all"), { b: { read: "eb" } });
  assert.deepEqual(bulkMarks(rows, { a: { read: "ea" } }, "archive_read"), { a: { read: "ea", archived: "ea" } });
  assert.deepEqual(bulkMarks(rows, {}, "archive_completed"), { b: { archived: "eb" } });
  assert.deepEqual(Object.keys(bulkMarks(rows, {}, "archive_all")), ["a", "b"]);
});

test("marks for events that moved on, ran out or whose tickets are gone are dropped", () => {
  const marks: Record<string, InboxMark> = {
    a: { read: "old", archived: "ea" },
    gone: { read: "x" },
    c: { snoozed: { event: "ec", until: "2026-03-01T00:00:00.000Z" } },
  };
  assert.deepEqual(pruneMarks(marks, new Map([["a", "ea"], ["c", "ec"]]), NOW), { a: { archived: "ea" } });
});

const pr = (patch: Partial<PrSummary>): PrSummary => ({
  repo: "lumen-demo/checkout-web", number: 101, title: "Retry slow payment calls", url: "https://github.com/lumen-demo/checkout-web/pull/101", state: "OPEN", isDraft: false,
  additions: 10, deletions: 2, changedFiles: 1, reviewDecision: "REVIEW_REQUIRED", mergeStateStatus: "CLEAN", checks: { passed: 3, skipped: 0, failed: 0, pending: 0 },
  canAdminMerge: false, canEnableAutoMerge: false, canDisableAutoMerge: false, autoMergeOn: false, mergeMethod: "squash", headSha: "abcdef0123456789", headBranch: "lw-1", error: null, ...patch,
});

test("pull requests: failing checks, else a review needed; drafts, merged and pending ones need nothing", () => {
  const review = prEvent("wks-a", pr({}), "2026-03-02T10:00:00.000Z")!;
  assert.equal(review.kind, "pr_review");
  assert.equal(review.preview, "Pull request #101 needs your review");
  assert.ok(recordId.safeParse(review.id).success);
  const checks = prEvent("wks-a", pr({ checks: { passed: 1, skipped: 0, failed: 2, pending: 1 } }), "x")!;
  assert.equal(checks.kind, "pr_checks_failed");
  assert.equal(checks.preview, "Checks failed: 2 failing checks on lumen-demo/checkout-web#101");
  // A new push is a new event.
  assert.notEqual(prEvent("wks-a", pr({ headSha: "1234567890ab" }), "x")!.id, review.id);
  for (const quiet of [pr({ isDraft: true }), pr({ state: "MERGED" }), pr({ checks: { passed: 0, skipped: 0, failed: 0, pending: 2 } }), pr({ reviewDecision: "APPROVED" }), pr({ error: "no access" })]) {
    assert.equal(prEvent("wks-a", quiet, "x"), null);
  }
});

test("push: event kinds map onto the existing switches, plus agents waiting on you", () => {
  assert.equal(pushKindOf("agent_finished"), "agent_comment");
  assert.equal(pushKindOf("agent_failed"), "task_failed");
  assert.equal(pushKindOf("agent_question"), "agent_waiting");
  assert.equal(pushKindOf("permission_requested"), "agent_waiting");
  assert.equal(pushKindOf("pr_review"), "other");
});

test("push: once per event, never for one already read, archived or snoozed, or a kind switched off", () => {
  const event = agentEvent(finished, turnsOf(TIMELINES[finished.id]!), "Fake agent")!;
  const prefs = { enabled: true, onlyNeedsMe: false, kinds: ["agent_comment" as const] };
  const view = { event, read: false, place: "inbox" as const };
  assert.equal(skipReason(view, prefs, new Set()), null);
  assert.equal(skipReason(view, { ...prefs, onlyNeedsMe: true }, new Set()), "routine update");
  for (const kind of ["agent_question", "agent_failed", "permission_requested"] as const) {
    assert.equal(skipReason({ ...view, event: { ...event, kind } }, { enabled: true, onlyNeedsMe: true, kinds: [pushKindOf(kind)] }, new Set()), null);
  }
  assert.equal(skipReason(view, prefs, new Set([event.id])), "already pushed");
  assert.equal(skipReason({ ...view, read: true }, prefs, new Set()), "already read");
  assert.equal(skipReason({ ...view, place: "archived" }, prefs, new Set()), "already archived");
  assert.equal(skipReason(view, { onlyNeedsMe: true, enabled: true, kinds: [] }, new Set()), "agent_comment is switched off");
  assert.equal(skipReason(view, { onlyNeedsMe: true, enabled: false, kinds: ["agent_comment"] }, new Set()), "push is off");
  // After a turn ends, only that agent's fresh event is its own.
  assert.equal(fromThisTurn(event, finished.id, Date.parse(event.at) + 1000), true);
  assert.equal(fromThisTurn(event, finished.id, Date.parse(event.at) + 10 * 60_000), false);
  assert.equal(fromThisTurn(event, "someone-else", Date.parse(event.at)), false);
});

test("push: titled with the key (and the connection's name when there are several), opening the ticket", () => {
  const event = agentEvent(finished, turnsOf(TIMELINES[finished.id]!), "Fake agent")!;
  const ticket = { id: "wks-aaaa000000000001", identifier: "LW-1", title: "Retry timeouts on checkout" };
  const one = localPushMessage(ticket, event, { connection: "default", label: null });
  assert.equal(one.title, "LW-1 · Fake agent finished");
  assert.equal(one.body, "Retry timeouts on checkout\nA 429 waits for Retry-After.");
  assert.equal(one.key, `local:${event.id}`);
  assert.deepEqual(one.open, { type: "screen", screenId: "issue", params: { issueId: ticket.id, scope: "all", connection: "default", latest: event.id } });
  assert.equal(localPushMessage(ticket, event, { connection: "paseo", label: "Local" }).title, "Local · LW-1 · Fake agent finished");
});
