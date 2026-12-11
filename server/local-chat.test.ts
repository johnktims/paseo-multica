import assert from "node:assert/strict";
import { test } from "node:test";
import type { LocalAgent, TimelineEntry } from "./paseo-api.ts";
import { chatIdOf, chatMetaOf, chatTitle, isChatAgent, readMark, STOPPED_REPLY, toChatSummary, toConversation, unreadCount } from "./local-chat.ts";
import { encodeId, messageCommentId, splitTurns } from "./paseo-model.ts";

const AGENT_ID = "55555555-5555-4555-8555-000000000001";

function agent(patch: Partial<LocalAgent> = {}): LocalAgent {
  return {
    id: AGENT_ID,
    provider: "fake-agent",
    model: "echo-1",
    cwd: "/tmp/chats",
    status: "idle",
    createdAt: "2026-03-02T09:00:00.000Z",
    updatedAt: "2026-03-02T09:05:00.000Z",
    lastUserMessageAt: null,
    title: "Chat",
    background: true,
    metadata: { "multica.chat": { createdAt: "2026-03-02T09:00:00.000Z" } },
    ...patch,
  };
}

let seq = 0;
const at = (minute: number, second = 0) => `2026-03-02T09:${String(minute).padStart(2, "0")}:${String(second).padStart(2, "0")}.000Z`;
const user = (text: string, time: string, turnId: string): TimelineEntry => ({ item: { type: "user_message", text, messageId: `paseo-m${seq + 1}` }, timestamp: time, seqStart: ++seq, turnId });
const said = (text: string, time: string, turnId: string): TimelineEntry => ({ item: { type: "assistant_message", text }, timestamp: time, seqStart: ++seq, turnId });
const failed = (message: string, time: string, turnId: string): TimelineEntry => ({ item: { type: "error", message }, timestamp: time, seqStart: ++seq, turnId });

test("chat metadata: only the plugin's key marks a chat, and only known fields are read", () => {
  assert.deepEqual(chatMetaOf(agent()), { createdAt: "2026-03-02T09:00:00.000Z" });
  assert.deepEqual(chatMetaOf({ metadata: { "multica.chat": { projectId: "p1", readThrough: at(3), extra: 1, createdAt: "" } } }), { projectId: "p1", readThrough: at(3) });
  assert.equal(chatMetaOf({ metadata: { "multica.chat": "yes" } }), null);
  assert.equal(chatMetaOf({ metadata: { "multica.ticket": { key: "LW-1" } } }), null);
  assert.equal(chatMetaOf({}), null);
  // The store knows chats on a host whose agents keep no metadata.
  assert.equal(isChatAgent({ id: "a", metadata: null }, new Set(["a"])), true);
  assert.equal(isChatAgent({ id: "b", metadata: null }, new Set(["a"])), false);
  assert.equal(chatIdOf(AGENT_ID), encodeId(AGENT_ID));
});

test("titles: the first message on one line, cut as Multica cuts them", () => {
  assert.equal(chatTitle("  How do\n I run  it? "), "How do I run it?");
  assert.equal(chatTitle("x".repeat(30)), "x".repeat(30));
  assert.equal(chatTitle("How do I run the checkout tests locally?"), "How do I run the checkout tes…");
  assert.equal(chatTitle(""), "New chat");
  // The context line a page adds ahead of the message is not what names the chat.
  assert.equal(chatTitle('Context: LUM-1 "Retry failed card payments"\n\nWhy is it slow?'), "Why is it slow?");
  assert.equal(chatTitle(undefined), "New chat");
});

test("conversation: answers with how long they took, a failure, a stop, and the turn in flight", () => {
  const entries = [
    user("First?", at(1), "t1"),
    said("Thinking aloud", at(1, 5), "t1"),
    said("First answer.", at(1, 20), "t1"),
    user("Break it", at(2), "t2"),
    failed("The provider went away", at(2, 3), "t2"),
    user("Long one", at(3), "t3"),
    user("Now?", at(4), "t4"),
  ];
  const turns = splitTurns(entries);
  const running = agent({ status: "running", activeTurn: { turnId: "t4", startedAt: at(4) } });
  const { messages, turn } = toConversation(running, turns, [], []);
  assert.deepEqual(
    messages.map((message) => [message.fromAgent, message.content, message.failure, message.elapsedMs]),
    [
      [false, "First?", null, null],
      [true, "First answer.", null, 20_000],
      [false, "Break it", null, null],
      [true, "", "The provider went away", null],
      [false, "Long one", null, null],
      [true, STOPPED_REPLY, null, null],
      [false, "Now?", null, null],
    ],
  );
  assert.equal(turn?.state, "running");
  assert.equal(turn?.since, at(4));
  // Ids are stable and distinct (the client keys rows and read marks on them).
  assert.equal(new Set(messages.map((message) => message.id)).size, messages.length);
});

test("conversation: messages waiting for their own turn, Paseo's queue first, then the plugin's", () => {
  const turns = splitTurns([user("Go", at(1), "t1"), said("Gone.", at(1, 2), "t1")]);
  const queued = [{ id: "paseo-q1", seq: 1, text: "Second", enqueuedAt: at(2) }];
  const pending = [{ id: "paseo-c3", text: "Third", at: at(3) }];
  const idle = toConversation(agent(), turns, queued, pending);
  assert.deepEqual(idle.messages.map((message) => [message.content, message.queued]), [["Go", false], ["Gone.", false], ["Second", true], ["Third", true]]);
  // Nothing in flight but messages waiting: the next is about to go.
  assert.equal(idle.turn?.state, "queued");
  // A pending message already in the timeline (delivered, the store not yet caught up) shows once.
  const delivered = splitTurns([user("Go", at(1), "t1"), said("Gone.", at(1, 2), "t1"), { ...user("Third", at(3), "t2"), item: { type: "user_message", text: "Third", messageId: "paseo-c3" } }]);
  const once = toConversation(agent({ status: "running" }), delivered, [], [{ id: "paseo-c3", text: "Third", at: at(3) }]);
  assert.equal(once.messages.filter((message) => message.content === "Third").length, 1);
  assert.ok(once.messages.some((message) => message.id === messageCommentId(AGENT_ID, "paseo-c3")));
});

test("summary: unread after the read mark, preview, replying, project", () => {
  const turns = splitTurns([user("How do I run the checkout tests locally?", at(1), "t1"), said("Run `npm test`.", at(1, 4), "t1"), user("And on CI?", at(2), "t2"), said("The same.", at(2, 3), "t2")]);
  const conversation = toConversation(agent(), turns, [], []);
  const context = { agentName: "Fake agent", agentChoice: "fake-agent/echo-1", record: undefined, meta: chatMetaOf(agent()), project: { id: "p-1", name: "lumen-web" } };
  const summary = toChatSummary(agent(), conversation, context);
  assert.equal(summary.title, "How do I run the checkout tes…");
  assert.equal(summary.unread, 2);
  assert.deepEqual(summary.lastMessage, { fromAgent: true, text: "The same.", at: at(2, 3), failed: false });
  assert.equal(summary.replying, false);
  assert.equal(summary.projectName, "lumen-web");
  assert.equal(summary.updatedAt, at(2, 3));
  // The store's read mark wins over the one the chat was created with.
  const read = toChatSummary(agent(), conversation, { ...context, record: { agentId: AGENT_ID, createdAt: at(0), readThrough: at(1, 30), pending: [] } });
  assert.equal(read.unread, 1);
  assert.equal(toChatSummary(agent(), conversation, { ...context, record: { agentId: AGENT_ID, createdAt: at(0), readThrough: at(1, 30), archivedAt: at(5), pending: [] } }).archived, true);
  // Reading moves the mark to the newest answer, never back.
  assert.equal(readMark(conversation.messages, at(1, 30)), at(2, 3));
  assert.equal(readMark(conversation.messages, at(9)), at(9));
  assert.equal(unreadCount(conversation.messages, readMark(conversation.messages, undefined)), 0);
});
