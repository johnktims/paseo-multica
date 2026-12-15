// Edit, the up arrow and Cancel on a queued chat message, on Multica (server/chat.ts moveQueuedChat),
// against a stubbed API with the routes' real shapes.
import assert from "node:assert/strict";
import { test } from "node:test";
import { ApiError } from "./api.ts";
import { moveQueuedChat, queuedChat, resendKey, submissionId, type RawChatMessage, type RawPendingTask } from "./chat.ts";

const agents = async () => new Map([["agent-1", { name: "Builder" }]]);

interface World {
  pending: RawPendingTask;
  messages: RawChatMessage[];
  calls: string[];
  cancel?(path: string): unknown;
  post?(body: Record<string, unknown>, attempt: number): unknown;
}

function world(overrides: Partial<World> = {}): World {
  return {
    pending: {
      task_id: "t-run",
      status: "running",
      created_at: "2026-01-01T00:00:00Z",
      can_supplement: true,
      queued_tasks: [
        { task_id: "t-1", status: "queued", created_at: "2026-01-01T00:01:00Z", message_id: "m-1", content: "First" },
        { task_id: "t-2", status: "queued", created_at: "2026-01-01T00:02:00Z", message_id: "m-2", content: "Second" },
      ],
    },
    messages: [{ id: "m-0", role: "user", content: "Hi", task_id: "t-run", created_at: "2026-01-01T00:00:00Z" }],
    calls: [],
    ...overrides,
  };
}

function api(w: World) {
  let posts = 0;
  return async (method: string, path: string, body?: unknown) => {
    w.calls.push(`${method} ${path}`);
    if (method === "GET" && path === "/api/chat/sessions/c1") return { id: "c1", agent_id: "agent-1" };
    if (method === "GET" && path.endsWith("/pending-task")) return w.pending;
    if (method === "GET" && path.endsWith("/messages")) return w.messages;
    if (method === "POST" && path.startsWith("/api/tasks/")) {
      if (w.cancel) return w.cancel(path);
      const id = /\/api\/tasks\/([^/]+)\/cancel/.exec(path)![1];
      const task = w.pending.queued_tasks!.find((item) => item.task_id === id)!;
      w.pending = { ...w.pending, queued_tasks: w.pending.queued_tasks!.filter((item) => item !== task) };
      return { id, status: "cancelled", cancelled_chat_message: { chat_session_id: "c1", message_id: task.message_id, content: task.content, restore_to_input: false } };
    }
    if (method === "POST" && path === "/api/chat/sessions/c1/messages") {
      posts += 1;
      if (w.post) return w.post(body as Record<string, unknown>, posts);
      const sent = body as { content: string; steer: boolean };
      const id = `m-new-${posts}`;
      if (sent.steer) w.messages.push({ id, role: "user", content: sent.content, task_id: "t-run", created_at: "2026-01-01T00:05:00Z" });
      else w.pending.queued_tasks!.push({ task_id: `t-new-${posts}`, status: "queued", created_at: "2026-01-01T00:05:00Z", message_id: id, content: sent.content });
      return { message_id: id, task_id: sent.steer ? "t-run" : `t-new-${posts}`, steered: sent.steer, queued: !sent.steer };
    }
    throw new Error(`unexpected ${method} ${path}`);
  };
}

test("Cancel takes the message's turn back only while it waits, and gives its text back", async () => {
  const w = world();
  const result = await moveQueuedChat({ chatId: "c1", messageId: "m-1", action: "withdraw" }, api(w) as never, agents);
  assert.deepEqual(result, { outcome: "withdrawn", agentName: "Builder", messageId: null, content: "First" });
  const cancel = w.calls.find((call) => call.startsWith("POST /api/tasks/"))!;
  assert.match(cancel, /^POST \/api\/tasks\/t-1\/cancel\?/);
  const query = new URLSearchParams(cancel.split("?")[1]);
  assert.equal(query.get("expected_status"), "queued", "the gate: refused once it has started");
  assert.equal(query.get("chat_session_id"), "c1");
  assert.equal(query.get("queue_action"), "remove");
  assert.ok(!w.calls.some((call) => call.endsWith("/messages") && call.startsWith("POST")), "nothing sent");
});

test("the up arrow sends the text into the running reply with steer: true, once", async () => {
  const w = world();
  const bodies: Record<string, unknown>[] = [];
  const base = api(w);
  const result = await moveQueuedChat({ chatId: "c1", messageId: "m-2", action: "steer" }, (async (method: string, path: string, body?: unknown) => {
    if (method === "POST" && path.endsWith("/messages")) bodies.push(body as Record<string, unknown>);
    return base(method, path, body);
  }) as never, agents);
  assert.equal(result.outcome, "steered");
  assert.equal(result.messageId, "m-new-1");
  assert.deepEqual(bodies, [{ content: "Second", submission_id: submissionId(resendKey("steer", "m-2", "Second")), steer: true }]);
  assert.equal(w.messages.filter((message) => message.content === "Second").length, 1);
});

test("the up arrow changes nothing when the reply ended or can't take added messages", async () => {
  const ended = world({ pending: { ...world().pending, status: "completed" } });
  assert.equal((await moveQueuedChat({ chatId: "c1", messageId: "m-1", action: "steer" }, api(ended) as never, agents)).outcome, "ended");
  const closed = world({ pending: { ...world().pending, can_supplement: false } });
  assert.equal((await moveQueuedChat({ chatId: "c1", messageId: "m-1", action: "steer" }, api(closed) as never, agents)).outcome, "unsupported");
  for (const w of [ended, closed]) assert.ok(!w.calls.some((call) => call.startsWith("POST")), "nothing taken back or sent");
});

test("a reply that ends between the check and the send: the message goes in as a turn of its own", async () => {
  const w = world();
  w.post = (body, attempt) => ({ message_id: `m-late-${attempt}`, task_id: "t-late", steered: false, queued: false, content: body.content });
  const result = await moveQueuedChat({ chatId: "c1", messageId: "m-1", action: "steer" }, api(w) as never, agents);
  assert.equal(result.outcome, "queued");
});

test("Edit on Multica only for the last one waiting: a newer message behind it (one that arrived while the dialog was open) changes nothing", async () => {
  const w = world();
  const result = await moveQueuedChat({ chatId: "c1", messageId: "m-1", action: "replace", content: "First, but better" }, api(w) as never, agents);
  assert.deepEqual([result.outcome, result.messageId], ["later", "m-1"]);
  assert.ok(!w.calls.some((call) => call.startsWith("POST")), "nothing taken back or sent");
  assert.deepEqual(w.pending.queued_tasks!.map((task) => task.content), ["First", "Second"]);
});

test("Edit sends the new text again (where it waited, when it was last) and reports the new id", async () => {
  const w = world();
  const result = await moveQueuedChat({ chatId: "c1", messageId: "m-2", action: "replace", content: "Second, but better" }, api(w) as never, agents);
  assert.equal(result.outcome, "edited");
  assert.deepEqual(w.pending.queued_tasks!.map((task) => task.content), ["First", "Second, but better"], "still after First");
  await assert.rejects(moveQueuedChat({ chatId: "c1", messageId: "m-1", action: "replace", content: "  " }, api(world()) as never, agents), /needs some text/);
});

test("a message that started (409 from the gate) or is gone changes nothing", async () => {
  const started = world();
  started.cancel = () => {
    started.messages.push({ id: "m-2", role: "user", content: "Second", task_id: "t-2", created_at: "2026-01-01T00:03:00Z" });
    throw new ApiError("POST /api/tasks/t-2/cancel: HTTP 409", 409, "task is running, not queued");
  };
  const result = await moveQueuedChat({ chatId: "c1", messageId: "m-2", action: "replace", content: "Changed" }, api(started) as never, agents);
  assert.equal(result.outcome, "started");
  assert.ok(!started.calls.some((call) => call === "POST /api/chat/sessions/c1/messages"), "the edit isn't sent as well");
  const gone = await moveQueuedChat({ chatId: "c1", messageId: "m-9", action: "withdraw" }, api(world()) as never, agents);
  assert.deepEqual([gone.outcome, gone.messageId], ["gone", null]);
  const went = world();
  went.messages.push({ id: "m-9", role: "user", content: "Earlier", task_id: "t-run", created_at: "2026-01-01T00:00:01Z" });
  assert.equal((await moveQueuedChat({ chatId: "c1", messageId: "m-9", action: "steer" }, api(went) as never, agents)).outcome, "started");
});

test("every answer to the send again lost: found when it landed, else the text comes back", async () => {
  const landed = world();
  landed.post = (body, attempt) => {
    if (attempt === 1) landed.pending.queued_tasks!.push({ task_id: "t-x", status: "queued", created_at: "2026-01-01T00:05:00Z", message_id: "m-x", content: body.content as string });
    throw new Error("socket hang up");
  };
  const found = await moveQueuedChat({ chatId: "c1", messageId: "m-2", action: "replace", content: "Changed" }, api(landed) as never, agents);
  assert.deepEqual([found.outcome, found.messageId], ["edited", "m-x"]);
  const lost = world();
  lost.post = () => {
    throw new Error("socket hang up");
  };
  const unsent = await moveQueuedChat({ chatId: "c1", messageId: "m-1", action: "steer" }, api(lost) as never, agents);
  assert.deepEqual([unsent.outcome, unsent.content], ["unsent", "First"]);
  assert.equal(lost.calls.filter((call) => call === "POST /api/chat/sessions/c1/messages").length, 3, "three tries under one submission id");
});

test("a double tap is one call; another action on the message waits and finds it gone", async () => {
  const w = world();
  const stub = api(w);
  const [a, b, c] = await Promise.all([
    queuedChat({ chatId: "c1", messageId: "m-1", action: "withdraw" }, stub as never, agents),
    queuedChat({ chatId: "c1", messageId: "m-1", action: "withdraw" }, stub as never, agents),
    queuedChat({ chatId: "c1", messageId: "m-1", action: "steer" }, stub as never, agents),
  ]);
  assert.equal(a, b);
  assert.equal(a.outcome, "withdrawn");
  assert.equal(c.outcome, "gone");
  assert.equal(w.calls.filter((call) => call.startsWith("POST /api/tasks/")).length, 1);
});

// Takes the turn back as Multica does, then runs `after` (what happens in the moment before the send).
function cancelThen(w: World, after: () => void) {
  w.cancel = (path) => {
    const id = /\/api\/tasks\/([^/]+)\/cancel/.exec(path)![1];
    const task = w.pending.queued_tasks!.find((item) => item.task_id === id)!;
    w.pending = { ...w.pending, queued_tasks: w.pending.queued_tasks!.filter((item) => item !== task) };
    after();
    return { id, status: "cancelled", cancelled_chat_message: { message_id: task.message_id, content: task.content } };
  };
}

test("the arrow never joins the reply after the one tapped for: the reply ending before the send keeps the message a turn of its own", async () => {
  const w = world();
  // Behind the running reply: m-1 (B) and m-2 (D). D's arrow; B starts before D is sent.
  cancelThen(w, () => {
    w.pending = { ...w.pending, task_id: "t-1", status: "running", queued_tasks: [] };
    w.messages.push({ id: "m-1", role: "user", content: "First", task_id: "t-1", created_at: "2026-01-01T00:03:00Z" });
  });
  const bodies: Record<string, unknown>[] = [];
  w.post = (body) => {
    bodies.push(body);
    w.pending.queued_tasks!.push({ task_id: "t-new", status: "queued", created_at: "2026-01-01T00:05:00Z", message_id: "m-new", content: body.content as string });
    return { message_id: "m-new", task_id: "t-new", steered: false, queued: true };
  };
  const result = await moveQueuedChat({ chatId: "c1", messageId: "m-2", action: "steer" }, api(w) as never, agents);
  assert.deepEqual([result.outcome, result.messageId], ["ended", "m-new"]);
  assert.equal(bodies.length, 1);
  assert.equal(bodies[0].steer, false, "not steered into B");
  assert.notEqual(bodies[0].submission_id, submissionId(resendKey("steer", "m-2", "Second")), "its own submission id");
});

test("the arrow says so when the reply ended in the instant after the last look and the message joined the next one", async () => {
  const w = world();
  w.post = (body) => ({ message_id: "m-new", task_id: "t-1", message_task_id: "t-1", steered: body.steer === true });
  const result = await moveQueuedChat({ chatId: "c1", messageId: "m-2", action: "steer" }, api(w) as never, agents);
  assert.equal(result.outcome, "next");
});

test("Edit says so when a message sent elsewhere landed between taking it back and sending it again", async () => {
  const w = world();
  cancelThen(w, () => w.pending.queued_tasks!.push({ task_id: "t-x", status: "queued", created_at: "2026-01-01T00:04:00Z", message_id: "m-x", content: "From the phone" }));
  const result = await moveQueuedChat({ chatId: "c1", messageId: "m-2", action: "replace", content: "Second, but better" }, api(w) as never, agents);
  assert.equal(result.outcome, "moved");
  assert.deepEqual(w.pending.queued_tasks!.map((task) => task.content), ["First", "From the phone", "Second, but better"]);
  // Nothing in the way: plain "edited".
  const clear = world();
  assert.equal((await moveQueuedChat({ chatId: "c1", messageId: "m-2", action: "replace", content: "Second, but better" }, api(clear) as never, agents)).outcome, "edited");
});

test("a lost answer to the take-back is looked into, never guessed at, and nothing is sent blindly", async () => {
  // Taken back, the answer lost: Cancel is done; Edit gives its text back instead of sending it.
  for (const [action, outcome, content] of [["withdraw", "withdrawn", "Second"], ["replace", "unsent", "Changed"], ["steer", "unsent", "Second"]] as const) {
    const w = world();
    cancelThen(w, () => {
      throw new Error("socket hang up");
    });
    const result = await moveQueuedChat({ chatId: "c1", messageId: "m-2", action, ...(action === "replace" ? { content: "Changed" } : {}) }, api(w) as never, agents);
    assert.deepEqual([result.outcome, result.content], [outcome, content], action);
    assert.ok(!w.calls.some((call) => call === "POST /api/chat/sessions/c1/messages"), `${action}: nothing sent`);
  }
  // Still queued: it says so.
  const kept = world();
  kept.cancel = () => {
    throw new Error("socket hang up");
  };
  await assert.rejects(moveQueuedChat({ chatId: "c1", messageId: "m-2", action: "withdraw" }, api(kept) as never, agents), /stays queued/);
  // Gone in meanwhile: started.
  const went = world();
  went.cancel = () => {
    went.pending = { ...went.pending, queued_tasks: went.pending.queued_tasks!.filter((item) => item.message_id !== "m-2") };
    went.messages.push({ id: "m-2", role: "user", content: "Second", task_id: "t-2", created_at: "2026-01-01T00:03:00Z" });
    throw new Error("socket hang up");
  };
  assert.equal((await moveQueuedChat({ chatId: "c1", messageId: "m-2", action: "withdraw" }, api(went) as never, agents)).outcome, "started");
});
