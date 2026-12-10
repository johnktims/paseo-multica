import assert from "node:assert/strict";
import { test } from "node:test";
import { ApiError, ApiTimeoutError } from "./api.ts";
import { buildConversation, sendFailure, sendChat, sortChats, submissionId, toChatSummary, turnFailure, type RawChatMessage } from "./chat.ts";
import { chatSignature, diffTopics, type Snapshot } from "./watch/diff.ts";

const agents = new Map([["agent-1", { name: "Builder", emoji: "🛠️" }]]);

test("a chat row: agent, unread count, last message preview, replying", () => {
  const summary = toChatSummary(
    { id: "c1", agent_id: "agent-1", title: "  ", status: "active", unread_count: 2, last_message: { content: `Line one\n\n${"x".repeat(200)}`, role: "assistant", created_at: "2026-01-02T00:00:00Z", failure_reason: null }, updated_at: "2026-01-01T00:00:00Z" },
    agents,
    new Set(["c1"]),
  );
  assert.equal(summary.title, "New chat");
  assert.equal(summary.agentName, "Builder");
  assert.equal(summary.agentEmoji, "🛠️");
  assert.equal(summary.unread, 2);
  assert.equal(summary.replying, true);
  assert.equal(summary.lastMessage?.fromAgent, true);
  assert.ok(summary.lastMessage!.text.startsWith("Line one x"));
  assert.ok(summary.lastMessage!.text.length <= 140);
  assert.equal(summary.updatedAt, "2026-01-02T00:00:00Z");
  // An unknown agent, no messages, archived, has_unread without a count.
  const bare = toChatSummary({ id: "c2", agent_id: "gone", status: "archived", has_unread: true, created_at: "2026-01-03T00:00:00Z" }, agents, new Set());
  assert.equal(bare.agentName, "Agent");
  assert.equal(bare.archived, true);
  assert.equal(bare.unread, 1);
  assert.equal(bare.lastMessage, null);
  assert.deepEqual(sortChats([summary, bare]).map((chat) => chat.id), ["c2", "c1"]);
});

test("the conversation: visible messages, then the queued ones, and the turn in flight", () => {
  const messages: RawChatMessage[] = [
    { id: "m1", role: "user", content: "Hi", created_at: "2026-01-01T00:00:00Z" },
    { id: "m2", role: "assistant", content: "", created_at: "2026-01-01T00:00:05Z", failure_reason: "run failed", elapsed_ms: 5000 },
    { id: "m3", role: "user", content: "Again", created_at: "2026-01-01T00:01:00Z" },
    { id: "s1", role: "system", content: "ignored", created_at: "2026-01-01T00:01:00Z" },
  ];
  const view = buildConversation(messages, {
    task_id: "t3",
    status: "dispatched",
    created_at: "2026-01-01T00:01:00Z",
    queued_tasks: [
      { task_id: "t4", created_at: "2026-01-01T00:01:10Z", message_id: "m4", content: "And then?" },
      // A wakeup's turn has no message of yours.
      { task_id: "t5", created_at: "2026-01-01T00:01:20Z", message_id: null, content: "" },
    ],
  });
  assert.deepEqual(view.turn, { id: "t3", state: "running", since: "2026-01-01T00:01:00Z" });
  assert.deepEqual(view.messages.map((message) => [message.id, message.fromAgent, message.queued]), [["m1", false, false], ["m2", true, false], ["m3", false, false], ["m4", false, true]]);
  assert.equal(view.messages[1]!.failure, "run failed");
  assert.equal(view.messages[1]!.elapsedMs, 5000);
  assert.deepEqual(buildConversation(messages, { supports_queue: true } as never).turn, null);
  assert.equal(buildConversation([], { task_id: "t1", status: "queued", created_at: "x" }).turn?.state, "queued");
  // A finished task isn't a turn in flight.
  assert.equal(buildConversation([], { task_id: "t1", status: "completed", created_at: "x" }).turn, null);
});

test("the idempotency key is a stable UUID per outbox entry", () => {
  const key = submissionId("lq3x9-abcdefghijkl");
  assert.equal(key, submissionId("lq3x9-abcdefghijkl"));
  assert.notEqual(key, submissionId("lq3x9-abcdefghijkm"));
  assert.match(key, /^[0-9a-f]{8}-[0-9a-f]{4}-5[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
});

test("a send's failure says whether it may have gone through", () => {
  assert.match(sendFailure(new ApiTimeoutError("POST /api/chat/sessions/c1/messages: timed out")), /may have been sent; Retry won't send it twice/);
  assert.equal(sendFailure(new ApiError("x", 409, "submission_id was already accepted with a different payload")), "Multica already has a different message under this send's id.");
  assert.equal(sendFailure(new ApiError("x", 400, "chat session is archived")), "Multica refused it: chat session is archived");
  assert.equal(sendFailure(new ApiError("x", 502, null)), "Multica refused it (HTTP 502).");
  assert.equal(sendFailure(new Error("POST /api/chat/sessions/c1/messages: socket hang up")), "socket hang up");
});

test("a send carries the key; a retry reads the chat first to tell a replay", async () => {
  const calls: { method: string; path: string; body?: unknown }[] = [];
  const api = async (method: string, path: string, body?: unknown) => {
    calls.push({ method, path, body });
    if (method === "POST") return { message_id: "m9", queued: true };
    if (path.endsWith("/messages")) return [{ id: "m9", role: "user", created_at: "x" }];
    return { queued_tasks: [] };
  };
  const first = await sendChat({ chatId: "c1", content: "Hello", clientId: "entry-0001" }, api as never);
  assert.deepEqual(first, { id: "m9", queued: true });
  assert.deepEqual(calls.map((call) => call.method), ["POST"]);
  assert.deepEqual(calls[0]!.body, { content: "Hello", submission_id: submissionId("entry-0001") });
  calls.length = 0;
  const again = await sendChat({ chatId: "c1", content: "Hello", clientId: "entry-0001", retry: true }, api as never);
  assert.equal(again.replayed, true);
  assert.deepEqual(calls.map((call) => call.method), ["GET", "GET", "POST"]);
  await assert.rejects(sendChat({ chatId: "c1", content: "  ", clientId: "entry-0002" }, api as never), /needs some text/);
});

test("the watcher announces a chat whose newest message, unread count or status changed", () => {
  const base: Snapshot = { inboxCount: 0, inbox: [], active: [], updated: {} };
  const row = (at: string, unread = 0, status = "active") => chatSignature({ last_message: { created_at: at }, unread_count: unread, status });
  const before = { ...base, chats: { a: row("1"), b: row("1") } };
  assert.deepEqual(diffTopics(before, { ...base, chats: { a: row("1"), b: row("1") } }), []);
  assert.deepEqual(diffTopics(before, { ...base, chats: { a: row("2"), b: row("1") } }), ["chat:a", "chats"]);
  assert.deepEqual(diffTopics(before, { ...base, chats: { a: row("1", 0, "archived"), b: row("1") } }), ["chat:a", "chats"]);
  assert.deepEqual(diffTopics(before, { ...base, chats: { a: row("1") } }), ["chat:b", "chats"]);
  assert.deepEqual(diffTopics(before, { ...base, chats: { a: row("1"), b: row("1"), c: row("3") } }), ["chat:c", "chats"]);
  // Without a chat list on either side (a server without chats), nothing.
  assert.deepEqual(diffTopics(base, { ...base, chats: { a: row("1") } }), []);
});

test("a failed turn: Multica's reason code in words, the runtime's own text stays the content", () => {
  assert.equal(turnFailure("agent_error.provider_quota_limit"), "the model provider's usage limit was reached");
  assert.equal(turnFailure("agent_error.runtime_offline"), "runtime offline");
  assert.equal(turnFailure("The run stopped."), "The run stopped.");
  assert.equal(turnFailure("  "), null);
  assert.equal(turnFailure(null), null);
  const [reply] = buildConversation([{ id: "m1", role: "assistant", content: "Usage limit reached; try again later.", created_at: "2026-01-01T00:00:00Z", failure_reason: "agent_error.provider_quota_limit", elapsed_ms: 3000 }], null).messages;
  assert.equal(reply!.content, "Usage limit reached; try again later.");
  assert.equal(reply!.failure, "the model provider's usage limit was reached");
});
