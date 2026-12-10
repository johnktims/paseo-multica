import assert from "node:assert/strict";
import { test } from "node:test";
import { CHAT_BACKSTOP_MS, chatsChanged, pollSnapshot, type WatchSnapshot } from "./snapshot.ts";

// Issue #128: a poll reads the chat list only when something may have changed, so a quiet tick is
// three calls (inbox, updated tickets, task snapshot).
function stubs(turns: () => unknown[]) {
  const paths: string[] = [];
  const get = async (path: string) => {
    paths.push(path.split("?")[0]!);
    if (path.startsWith("/api/issues")) return { issues: [], total: 0 };
    if (path === "/api/agent-task-snapshot") return turns();
    if (path === "/api/chat/sessions") return [{ id: "c1", updated_at: "2026-12-01T00:00:00Z", unread_count: 0 }];
    throw new Error(`unexpected ${path}`);
  };
  const run = async () => [];
  return { paths, get, run };
}

const T0 = Date.parse("2026-12-07T12:00:00Z");

test("the chat list is read on the first poll, then only when a chat turn starts or ends, or once a minute", async () => {
  let turns: unknown[] = [];
  const { paths, get, run } = stubs(() => turns);
  const chatReads = () => paths.filter((path) => path === "/api/chat/sessions").length;
  let previous: WatchSnapshot = await pollSnapshot(run, null, T0, get);
  assert.equal(chatReads(), 1);
  assert.ok(previous.chats && "c1" in previous.chats);

  // A quiet tick: three calls, and the last list is kept.
  paths.length = 0;
  const quiet = await pollSnapshot(run, previous, T0 + 10_000, get);
  assert.deepEqual(paths.sort(), ["/api/agent-task-snapshot", "/api/issues"]);
  assert.deepEqual(quiet.chats, previous.chats);
  previous = quiet;

  // A chat turn starts, then ends (it becomes the agent's latest finished task): both read the list.
  turns = [{ id: "t1", agent_id: "a1", issue_id: null, chat_session_id: "c1", status: "running", created_at: "2026-12-07T12:00:15Z" }];
  previous = await pollSnapshot(run, previous, T0 + 20_000, get);
  assert.equal(chatReads(), 1);
  turns = [{ id: "t1", agent_id: "a1", issue_id: null, chat_session_id: "c1", status: "completed", created_at: "2026-12-07T12:00:15Z" }];
  previous = await pollSnapshot(run, previous, T0 + 30_000, get);
  assert.equal(chatReads(), 2);
  previous = await pollSnapshot(run, previous, T0 + 40_000, get);
  assert.equal(chatReads(), 2);

  // The plugin changed a chat (sent, read, archived): the next poll reads it.
  chatsChanged();
  previous = await pollSnapshot(run, previous, T0 + 50_000, get);
  assert.equal(chatReads(), 3);

  // Nothing for a minute: read again, for changes made elsewhere that start no turn.
  previous = await pollSnapshot(run, previous, T0 + 50_000 + CHAT_BACKSTOP_MS - 10_000, get);
  assert.equal(chatReads(), 3);
  previous = await pollSnapshot(run, previous, T0 + 50_000 + CHAT_BACKSTOP_MS, get);
  assert.equal(chatReads(), 4);
});

test("a failed chat read keeps the last list and tries again on the next poll", async () => {
  let fail = false;
  const { get: base, run } = stubs(() => []);
  let chatCalls = 0;
  const get = async (path: string) => {
    if (path === "/api/chat/sessions") {
      chatCalls += 1;
      if (fail) throw new Error("HTTP 502");
    }
    return base(path);
  };
  const first = await pollSnapshot(run, null, T0, get);
  fail = true;
  chatsChanged();
  const failed = await pollSnapshot(run, first, T0 + 10_000, get);
  assert.deepEqual(failed.chats, first.chats);
  fail = false;
  await pollSnapshot(run, failed, T0 + 20_000, get);
  assert.equal(chatCalls, 3);
});
