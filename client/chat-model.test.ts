import assert from "node:assert/strict";
import { test } from "node:test";
import type { ChatMessage, ChatSummary } from "../shared/contracts.ts";
import { chatGone, duration, plainText, mergeChats, messageHint, pendingFor, queuePositions, rowPreview, ticketFromChat, turnLine, unreadTotal } from "./chat-model.ts";
import { chatIdOf, chatLane, chatSendInput, enqueue, isChatEntry, markSent, statusLine, laneOf } from "./outbox.ts";

const chat = (id: string, updatedAt: string, extra: Partial<ChatSummary> = {}): ChatSummary => ({ id, agentId: "a1", agentName: "Builder", title: `Chat ${id}`, archived: false, unread: 0, lastMessage: null, updatedAt, replying: false, ...extra });
const message = (id: string, fromAgent: boolean, content: string, extra: Partial<ChatMessage> = {}): ChatMessage => ({ id, fromAgent, content, at: "2026-01-01T00:00:00Z", failure: null, elapsedMs: null, queued: false, ...extra });

test("chats from every host in one list, newest first, each with its host", () => {
  const rows = mergeChats([
    { hostId: "h1", chats: [chat("a", "2026-01-03T00:00:00Z"), chat("b", "2026-01-01T00:00:00Z", { unread: 2 })] },
    { hostId: "h2", connection: "ops", chats: [chat("c", "2026-01-02T00:00:00Z", { unread: 1 })] },
  ]);
  assert.deepEqual(rows.map((row) => [row.hostId, row.connection, row.chat.id]), [["h1", null, "a"], ["h2", "ops", "c"], ["h1", null, "b"]]);
  assert.equal(unreadTotal([{ chats: [chat("b", "", { unread: 2 })] }, { chats: [chat("c", "", { unread: 1 })] }]), 3);
});

test("a row's preview says who spoke last, or that a reply is coming or failed", () => {
  assert.equal(rowPreview(chat("a", "")), "Ask Builder anything");
  assert.equal(rowPreview(chat("a", "", { lastMessage: { fromAgent: false, text: "Hi", at: "", failed: false } })), "You: Hi");
  assert.equal(rowPreview(chat("a", "", { lastMessage: { fromAgent: true, text: "Hello", at: "", failed: false } })), "Hello");
  assert.equal(rowPreview(chat("a", "", { lastMessage: { fromAgent: true, text: "", at: "", failed: true } })), "Builder's reply failed");
  assert.equal(rowPreview(chat("a", "", { replying: true })), "Builder is replying…");
});

test("hints: how long a reply took, and where a queued message waits", () => {
  assert.equal(duration(38_000), "38s");
  assert.equal(duration(125_000), "2m 5s");
  assert.equal(duration(3_780_000), "1h 3m");
  assert.equal(messageHint(message("m", true, "x", { elapsedMs: 38_000 }), "Builder", 1), "Replied in 38s");
  assert.equal(messageHint(message("m", true, "", { failure: "boom", elapsedMs: 1000 }), "Builder", 1), null);
  assert.equal(messageHint(message("m", false, "x"), "Builder", 1), null);
  const queued = [message("m1", false, "a"), message("m2", false, "b", { queued: true }), message("m3", false, "c", { queued: true })];
  const positions = queuePositions(queued);
  assert.deepEqual([...positions], [["m2", 1], ["m3", 2]]);
  assert.equal(messageHint(queued[1]!, "Builder", positions.get("m2")!), "Queued · Builder answers this after the current reply");
  assert.equal(messageHint(queued[2]!, "Builder", positions.get("m3")!), "Queued · Builder answers this after 2 replies ahead of it");
  assert.equal(turnLine("Builder", { state: "running", since: "2026-01-01T00:00:00Z" }, Date.parse("2026-01-01T00:00:12Z")), "Builder is replying · 12s");
  assert.equal(turnLine("Builder", { state: "queued", since: "" }, 0), "Waiting for Builder to pick this up");
});

test("chat messages ride the comment outbox in a lane of their own per chat", () => {
  const lane = chatLane("c1");
  assert.equal(lane, "chat:c1");
  let entries = enqueue([], { id: "e1-abcdefghij", source: "h1", issueId: lane, identifier: "Builder", parentId: null, content: "Hi", draftKey: "d" });
  entries = enqueue(entries, { id: "e2-abcdefghij", source: "h1", issueId: "issue-1", identifier: "LUM-1", parentId: null, content: "Comment", draftKey: "d2" });
  assert.equal(isChatEntry(entries[0]!), true);
  assert.equal(isChatEntry(entries[1]!), false);
  assert.equal(chatIdOf(entries[0]!), "c1");
  assert.notEqual(laneOf(entries[0]!), laneOf(entries[1]!));
  assert.deepEqual(chatSendInput({ ...entries[0]!, attempts: 2 }), { chatId: "c1", content: "Hi", clientId: "e1-abcdefghij", retry: true, since: entries[0]!.createdAt });
  assert.equal(chatSendInput({ ...entries[0]!, attempts: 1 }).retry, false);
  // What the conversation draws: the chat's own entries not yet among its messages.
  const sent = markSent(entries, "e1-abcdefghij", "m1");
  assert.deepEqual(pendingFor(sent, "h1", "c1", new Set()).map((entry) => entry.id), ["e1-abcdefghij"]);
  assert.deepEqual(pendingFor(sent, "h1", "c1", new Set(["m1"])), []);
  assert.deepEqual(pendingFor(sent, "h2", "c1", new Set()), []);
  const failed = { ...entries[0]!, status: "failed" as const, error: null };
  assert.equal(statusLine(entries[0]!, failed, true), "Waiting: the message above wasn't sent");
});

test("Make this a ticket: title from your first message, the conversation quoted, the chat's agent assigned", () => {
  const prefill = ticketFromChat({ title: "Retry flakes", agentId: "a1", agentName: "Builder" }, [
    message("m1", false, "Why does the retry test fail on Mondays?\nIt passes on a rerun."),
    message("m2", true, "It reads the clock twice.\n\nFreeze it in the test."),
    message("m3", false, "", {}),
    message("m4", true, "", { failure: "run failed" }),
  ]);
  assert.equal(prefill.title, "Retry flakes");
  assert.equal(prefill.assigneeId, "a1");
  assert.equal(
    prefill.description,
    "From a chat with Builder:\n\n**You:**\n\n> Why does the retry test fail on Mondays?\n> It passes on a rerun.\n\n**Builder:**\n\n> It reads the clock twice.\n>\n> Freeze it in the test.\n\n**Builder:**\n\n> (failed: run failed)",
  );
  const mondays = message("m1", false, "[LUM-1](mention://issue/i1)\n\nThe checkout retry test fails most Monday mornings and passes on a rerun. Any idea why that is?");
  const cut = ticketFromChat({ title: "The checkout retry test fails…", agentId: "a1", agentName: "B" }, [mondays]);
  // A title Multica cut with "…" gives way to the first message, cut at a word, without the mention.
  assert.equal(cut.title, "The checkout retry test fails most Monday mornings and passes on a rerun. Any…");
  assert.ok(cut.title.length <= 80);
  assert.equal(ticketFromChat({ title: "New chat", agentId: "a1", agentName: "B" }, [message("m1", false, "Short one")]).title, "Short one");
  const long = ticketFromChat({ title: "New chat", agentId: "a1", agentName: "Builder" }, [message("m1", false, "x".repeat(200))]);
  assert.equal(long.title.length, 80);
  assert.ok(long.title.endsWith("…"));
  assert.equal(ticketFromChat({ title: "Chat title", agentId: "a1", agentName: "B" }, []).title, "Chat title");
});

test("a chat that is gone is told apart from a chat that failed to load", () => {
  assert.equal(chatGone("Request failed: GET /api/chat/sessions/c1/messages: HTTP 404: chat session not found"), true);
  assert.equal(chatGone("GET /api/chat/sessions/c1: HTTP 500"), false);
  assert.equal(chatGone("timed out after 15 s"), false);
});

test("a row's preview reads the last message's markdown as plain text", () => {
  assert.equal(plainText("- **Amounts** stay in `cents`;\n- see [the docs](https://example.test)"), "Amounts stay in cents; see the docs");
  assert.equal(plainText("## Plan\n\n1. Freeze the _clock_\n> quoted"), "Plan Freeze the clock quoted");
  assert.equal(plainText("snake_case_name stays"), "snake_case_name stays");
});
