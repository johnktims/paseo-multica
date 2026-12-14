// Multica's Chat for the fake API server (issue #100): conversations with one agent, outside any
// ticket. Invented chats are seeded with the rest of the state (fixtures.mjs); the routes in
// api-server.mjs read and write them here.
//
// The agent's side is scripted: each message starts a turn of its own, queued behind the agent's
// turn in flight, as Multica does. A turn's start and end are fixed when it is created (it starts
// when the one before it ends and takes `replyMs`), and `advance` writes each finished turn's reply
// the first time anything reads the chat after it ended, with the time it ended. So the replies
// come without a timer, survive a restart of the server, and are the same whatever polls them.
// A message containing "[fail]" makes its turn fail (a reply with a failure reason).
import { existsSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";

// How long the scripted agent takes to answer a message, unless chat-control.json says otherwise.
export const DEFAULT_REPLY_MS = 4_000;
// The seeded chat whose reply is still coming when the harness starts.
const IN_FLIGHT_MS = 10 * 60_000;

const uuid = (kind, n) => `${kind}000000-0000-4000-8000-${String(n).padStart(12, "0")}`;

// [n, agent, title, minutes ago it started, [role, text, minutes ago][], extras]
const CHATS = [
  [
    1,
    "builder",
    "Why the retry test flakes on Mondays",
    190,
    [
      ["user", "The checkout retry test fails most Monday mornings and passes on a rerun. Any idea why?", 190],
      [
        "assistant",
        "It reads the clock twice. The test builds a card that expires \"next month\" from today's date, then the retry path checks the expiry again a moment later. On the first business day of a month, after a weekend, the two reads can land on different sides of the cutover the fixture uses.\n\nTwo ways out:\n\n1. Freeze the clock in the test (`useFakeTimers` with a fixed date).\n2. Pass `now` into `isExpired` instead of calling `Date.now()` inside it.\n\nI'd do both; the second one also makes the retry path easier to reason about.",
        188,
      ],
      ["user", "Makes sense. Is anything else in that suite reading the clock?", 186],
      ["assistant", "Only `formatReceiptDate`, and it already takes the date as an argument. The suite is otherwise clock-free. The fix is in https://github.com/lumen-demo/checkout-web/pull/101, tracked as LUM-1; background reading on testing with time: https://example.com/testing-time.", 185],
    ],
    { readAll: true },
  ],
  [
    2,
    "reviewer",
    "What to check in a payments PR",
    40,
    [
      ["user", "Give me a short checklist for reviewing a pull request that touches payments.", 40],
      [
        "assistant",
        "- **Amounts** stay in minor units (cents) end to end; no floats.\n- **Idempotency**: every call to the payment provider carries a key, and a retry reuses it.\n- **Errors**: declines are shown to the person; provider outages are retried, not shown.\n- **Logs** never include card numbers, CVCs or full tokens.\n- **Tests** cover a decline, a timeout and a duplicate submit.",
        39,
      ],
    ],
    { readAll: false },
  ],
  [
    3,
    "docsBot",
    "Changelog wording for the next release",
    3,
    [["user", "Draft a two-line changelog entry for the faster status page and the new retry banner.", 2]],
    { inFlight: true, readAll: true },
  ],
];

// The Operations workspace (FAKE_MULTICA_FIXTURES=ops) words its chats differently, so merged lists
// show which host a row came from.
const OPS_TITLES = { 1: "Why the nightly export stalls on Sundays", 2: "What to check before a failover", 3: "Incident summary for the status page" };

// The title Multica gives a chat from its first message (its chattitle.Derive): the first line outside
// fenced code, skipping lines of nothing but mention links (the page a client puts ahead of the
// message), with Markdown marks removed and links reduced to their label, whitespace collapsed, at
// most 30 characters with a single "…".
const MENTIONS_ONLY = /^(?:\[(?:\\.|[^\]\\])*\]\(mention:\/\/[^)]*\)\s*)+$/;
export function chatTitle(text) {
  let line = "";
  let fence = "";
  for (const candidate of text.split("\n")) {
    const trimmed = candidate.trim();
    if (!trimmed) continue;
    const open = /^(?:`{3,}|~{3,})/.exec(trimmed)?.[0] ?? "";
    if (fence) {
      if (open === trimmed && open.startsWith(fence)) fence = "";
      continue;
    }
    if (open && (open[0] === "~" || !trimmed.slice(open.length).includes("`"))) {
      fence = open;
      continue;
    }
    if (!line) line = candidate;
    if (!MENTIONS_ONLY.test(trimmed)) {
      line = candidate;
      break;
    }
  }
  line = line.replace(/```.*?```/g, " ").replace(/[#*`>~_]/g, "").replace(/!?\[([^\]]*)\]\([^)]*\)/g, "$1").replace(/\s+/g, " ").trim();
  const chars = [...line];
  return chars.length <= 30 ? line : `${chars.slice(0, 29).join("").trimEnd()}…`;
}

// The reply the scripted agent writes for a message.
export function scriptedReply(text) {
  // The page a client puts ahead of the message (a mention line) is context, not what was asked.
  const asked = text.replace(/^(?:\s*\[(?:\\.|[^\]\\])*\]\(mention:\/\/[^)]*\)\s*\n)+/, "");
  const quoted = asked.replace(/\s+/g, " ").trim();
  const subject = quoted.length > 60 ? `${quoted.slice(0, 57)}...` : quoted;
  return `On "${subject}": here's a first pass.\n\n- I looked at what you described and the obvious causes first.\n- Nothing here needs a ticket yet; say the word and I'll write one up.`;
}

export function seedChats(now, agents, me, variant) {
  const at = (minutesAgo) => new Date(now - minutesAgo * 60_000).toISOString();
  const sessions = [];
  const messages = [];
  const tasks = [];
  let messageN = 0;
  let taskN = 0;
  for (const [n, agent, title, startedMinutes, lines, extras] of CHATS) {
    const id = uuid("c2", n);
    const last = lines.at(-1);
    sessions.push({
      id,
      agent_id: agents[agent],
      creator_id: me,
      title: variant === "ops" ? OPS_TITLES[n] : title,
      status: "active",
      pinned: false,
      // Read up to the newest message, or to just before the agent's last reply (one unread).
      last_read_at: extras.readAll ? at(last[2] - 0.5) : at(last[2] + 0.5),
      created_at: at(startedMinutes),
      updated_at: at(last[2]),
    });
    lines.forEach(([role, content, minutesAgo], index) => {
      const taskId = role === "user" ? uuid("c4", ++taskN) : uuid("c4", taskN);
      const message = { id: uuid("c3", ++messageN), chat_session_id: id, role, content: variant === "ops" && role === "user" && n === 3 ? "Draft a two-line summary of last night's incident for the status page." : content, task_id: taskId, created_at: at(minutesAgo), failure_reason: null, elapsed_ms: role === "assistant" ? 60_000 : null, message_kind: "message" };
      messages.push(message);
      if (role === "user") {
        // The seeded in-flight chat's last message is still being answered.
        const done = !(extras.inFlight && index === lines.length - 1);
        tasks.push({
          id: taskId,
          chat_session_id: id,
          message_id: message.id,
          content: message.content,
          created_at: message.created_at,
          starts_at: message.created_at,
          ends_at: done ? at(minutesAgo - 1) : new Date(now + IN_FLIGHT_MS).toISOString(),
          status: done ? "completed" : "running",
          fail: false,
        });
      }
    });
  }
  return { chatSessions: sessions, chatMessages: messages, chatTasks: tasks, chatSubmissions: {} };
}

// --- Behaviour -----------------------------------------------------------------------------------

// Latency, failures and reply speed for the chat routes, from "chat-control.json" beside the state
// file, read on every call (a test can change it while the daemon runs):
//   { "delayMs": 8000 }     a send waits that long before answering
//   { "fail": "before" }    a send fails without posting
//   { "fail": "after" }     a send posts, then the connection drops (the caller can't tell)
//   { "times": 2 }          the send controls apply to the next two sends only, then the file goes
//   { "readDelayMs": 2000 } every other chat route waits that long
//   { "replyMs": 4000 }     how long the scripted agent takes per message (default 4 s)
function controlPath() {
  return join(dirname(process.env.FAKE_MULTICA_STATE || join(tmpdir(), "fake-multica-state.json")), "chat-control.json");
}

export function readChatControl() {
  const path = controlPath();
  if (!existsSync(path)) return {};
  try {
    return JSON.parse(readFileSync(path, "utf8"));
  } catch {
    return {};
  }
}

// The control for one send, counting it against `times`.
export function takeSendControl() {
  const path = controlPath();
  const control = readChatControl();
  if (typeof control.times === "number") {
    if (control.times <= 1) rmSync(path, { force: true });
    else writeFileSync(path, JSON.stringify({ ...control, times: control.times - 1 }));
  }
  return control;
}

function ensure(state) {
  state.chatSessions ??= [];
  state.chatMessages ??= [];
  state.chatTasks ??= [];
  state.chatSubmissions ??= {};
}

// Writes the replies of turns that have ended by `now`. Returns whether anything changed.
export function advance(state, now = Date.now()) {
  ensure(state);
  let changed = false;
  for (const task of state.chatTasks) {
    if (task.status === "completed" || task.status === "failed" || task.status === "cancelled") continue;
    const status = Date.parse(task.ends_at) <= now ? (task.fail ? "failed" : "completed") : Date.parse(task.starts_at) <= now ? "running" : "queued";
    if (status === task.status) continue;
    // A queued message becomes visible when its turn starts, and Multica moves it to just after the
    // reply before it (its time changes, the turn's doesn't), so the chat reads message, reply,
    // message, reply.
    if (task.status === "queued") {
      const message = state.chatMessages.find((item) => item.id === task.message_id);
      const anchor = new Date(Date.parse(task.starts_at) + 1).toISOString();
      if (message && message.created_at < anchor) message.created_at = anchor;
    }
    task.status = status;
    changed = true;
    if (status !== "completed" && status !== "failed") continue;
    state.chatMessages.push({
      id: task.id.replace(/^c4/, "c5"),
      chat_session_id: task.chat_session_id,
      role: "assistant",
      // Like Multica: the failure's reason is a code, and the runtime's own words are the content.
      content: task.fail ? "The model provider refused the run: usage limit reached. Try again later. (fake multica)" : scriptedReply(task.content),
      task_id: task.id,
      created_at: task.ends_at,
      failure_reason: task.fail ? "agent_error.provider_quota_limit" : null,
      elapsed_ms: Date.parse(task.ends_at) - Date.parse(task.created_at),
      message_kind: "message",
    });
    const session = state.chatSessions.find((item) => item.id === task.chat_session_id);
    if (session) session.updated_at = task.ends_at;
  }
  return changed;
}

const IN_FLIGHT = new Set(["queued", "running"]);

// The session's turns not yet ended, the one in progress (or next) first.
function pendingTasks(state, sessionId) {
  return state.chatTasks
    .filter((task) => task.chat_session_id === sessionId && IN_FLIGHT.has(task.status))
    .sort((a, b) => (a.status === "running") !== (b.status === "running") ? (a.status === "running" ? -1 : 1) : a.created_at.localeCompare(b.created_at));
}

export function sessionRow(state, session) {
  const messages = state.chatMessages.filter((message) => message.chat_session_id === session.id).sort((a, b) => a.created_at.localeCompare(b.created_at));
  const last = messages.at(-1) ?? null;
  const unread = messages.filter((message) => message.role === "assistant" && message.created_at > session.last_read_at).length;
  return {
    id: session.id,
    workspace_id: state.workspace_id,
    agent_id: session.agent_id,
    creator_id: session.creator_id,
    project_id: null,
    title: session.title,
    status: session.status,
    has_unread: unread > 0,
    unread_count: unread,
    last_message: last ? { content: last.content, role: last.role, created_at: last.created_at, failure_reason: last.failure_reason, message_kind: "message" } : null,
    pinned: session.pinned,
    created_at: session.created_at,
    updated_at: session.updated_at,
  };
}

// One chat as Multica answers it outside the list (GET, POST, PATCH archive): the list row's fields,
// but the unread count and last message are only worked out for the list, so they say 0 and null.
export function bareSession(state, session) {
  return { ...sessionRow(state, session), has_unread: false, unread_count: 0, last_message: null };
}

export function listSessions(state, all) {
  ensure(state);
  return state.chatSessions
    .filter((session) => all || session.status === "active")
    .map((session) => sessionRow(state, session))
    .sort((a, b) => (b.last_message?.created_at ?? b.updated_at).localeCompare(a.last_message?.created_at ?? a.updated_at));
}


// The visible messages: everything except a message whose turn is queued behind another one.
export function visibleMessages(state, sessionId) {
  const [head] = pendingTasks(state, sessionId);
  const hidden = new Set(state.chatTasks.filter((task) => task.chat_session_id === sessionId && task.status === "queued" && task.id !== head?.id).map((task) => task.message_id));
  return state.chatMessages
    .filter((message) => message.chat_session_id === sessionId && !hidden.has(message.id))
    .sort((a, b) => a.created_at.localeCompare(b.created_at))
    .map(({ id, chat_session_id, role, content, task_id, created_at, failure_reason, elapsed_ms, message_kind, attachments }) => ({ attachments, id, chat_session_id, role, content, task_id, created_at, failure_reason, elapsed_ms, message_kind, quick_actions: [] }));
}

// Whether the turn in flight takes added messages (`steer: true` on a send): a running one, unless
// chat-control.json says `{"noSteer": true}` (a runtime that can't).
function canSupplement(head) {
  return Boolean(head && head.status === "running" && !readChatControl().noSteer);
}

export function pendingTask(state, sessionId) {
  const [head, ...rest] = pendingTasks(state, sessionId);
  if (!head) return { supports_queue: true, can_supplement: false };
  return {
    task_id: head.id,
    status: head.status,
    created_at: head.created_at,
    supports_queue: true,
    can_supplement: canSupplement(head),
    ...(rest.length ? { queued_tasks: rest.map((task) => ({ task_id: task.id, status: "queued", created_at: task.created_at, message_id: task.message_id, content: task.content })) } : {}),
  };
}

export function allPending(state) {
  ensure(state);
  return { tasks: state.chatTasks.filter((task) => IN_FLIGHT.has(task.status)).map((task) => ({ task_id: task.id, status: task.status, chat_session_id: task.chat_session_id })) };
}

// A member's message: stored at once, with a turn of its own queued behind the agent's turn in
// flight. `submission` (Multica's idempotency key) returns the first acceptance on a repeat.
// `steer`: into the turn in flight when it can take added messages (the message joins that turn and
// shows at once; `steered: true`), else queued like any other, as Multica does.
export function sendMessage(state, session, { content, submissionId, steer = false }, nextId, replyMs, now = Date.now()) {
  ensure(state);
  const key = submissionId ? `${session.id}:${submissionId}` : null;
  if (key && state.chatSubmissions[key]) {
    const earlier = state.chatSubmissions[key];
    if (earlier.content !== content) return { status: 409, body: { error: "submission_id was already accepted with a different payload" } };
    return { status: 201, body: earlier.response, replayed: true };
  }
  const ahead = pendingTasks(state, session.id);
  if (steer && canSupplement(ahead[0])) {
    const head = ahead[0];
    const createdAt = new Date(now).toISOString();
    const messageId = nextId("c3");
    state.chatMessages.push({ id: messageId, chat_session_id: session.id, role: "user", content, task_id: head.id, created_at: createdAt, failure_reason: null, elapsed_ms: null, message_kind: "message" });
    state.chatSupplements ??= [];
    state.chatSupplements.push({ task_id: head.id, message_id: messageId, created_at: createdAt });
    session.updated_at = createdAt;
    const response = { message_id: messageId, task_id: head.id, steered: true, supports_queue: true, queued: false, message_task_id: head.id, message_created_at: createdAt, created_at: createdAt, attachment_ids: null };
    if (key) state.chatSubmissions[key] = { content, response };
    return { status: 201, body: response, replayed: false };
  }
  const lastEnd = Math.max(now, ...ahead.map((task) => Date.parse(task.ends_at)));
  const createdAt = new Date(now).toISOString();
  const taskId = nextId("c4");
  const messageId = nextId("c3");
  state.chatTasks.push({
    id: taskId,
    chat_session_id: session.id,
    message_id: messageId,
    content,
    created_at: createdAt,
    starts_at: new Date(lastEnd).toISOString(),
    ends_at: new Date(lastEnd + replyMs).toISOString(),
    status: ahead.length ? "queued" : "running",
    fail: content.includes("[fail]"),
  });
  state.chatMessages.push({ id: messageId, chat_session_id: session.id, role: "user", content, task_id: taskId, created_at: createdAt, failure_reason: null, elapsed_ms: null, message_kind: "message" });
  // Multica names an untitled chat from its first message as soon as it is sent.
  if (!session.title) session.title = chatTitle(content);
  session.updated_at = createdAt;
  const response = { message_id: messageId, task_id: taskId, steered: false, supports_queue: true, queued: ahead.length > 0, message_task_id: taskId, message_created_at: createdAt, created_at: createdAt, attachment_ids: null };
  if (key) state.chatSubmissions[key] = { content, response };
  return { status: 201, body: response, replayed: false };
}

// The chat turns as Multica lists them among an agent's tasks (the task snapshot, `agent tasks`):
// kind "chat", `issue_id: ""` and the chat's id (issue #157 checked the real shape).
export function chatTaskRows(state) {
  return (state.chatTasks ?? []).map((task) => ({
    id: task.id,
    agent_id: (state.chatSessions ?? []).find((session) => session.id === task.chat_session_id)?.agent_id ?? null,
    issue_id: "",
    kind: "chat",
    chat_session_id: task.chat_session_id,
    status: task.status,
    created_at: task.created_at,
    started_at: task.status === "queued" ? null : task.starts_at,
    completed_at: task.status === "completed" || task.status === "failed" ? task.ends_at : null,
  }));
}

// `POST /api/tasks/<id>/cancel` on a chat turn: with `expected_status=queued` (how Multica's own queue
// rows take a message back) a turn that has started is refused with 409. The message goes with its
// turn (Multica answers with it as `cancelled_chat_message`), and the turns behind it move up.
export function cancelChatTask(state, taskId, { expectedStatus = null, queueAction = null } = {}, now = Date.now()) {
  ensure(state);
  const task = state.chatTasks.find((item) => item.id === taskId);
  if (!task) return null;
  if (expectedStatus && task.status !== expectedStatus) return { status: 409, body: { error: `task is ${task.status}, not ${expectedStatus}` } };
  const message = state.chatMessages.find((item) => item.id === task.message_id);
  const wasQueued = task.status === "queued";
  if (IN_FLIGHT.has(task.status)) {
    task.status = "cancelled";
    task.ends_at = new Date(now).toISOString();
  }
  if (wasQueued) state.chatMessages = state.chatMessages.filter((item) => item.id !== task.message_id);
  // The turns behind it start when the one before them ends, as when they were queued.
  const rest = pendingTasks(state, task.chat_session_id);
  let end = rest[0]?.status === "running" ? Date.parse(rest[0].ends_at) : now;
  for (const next of rest) {
    if (next.status === "running") continue;
    const length = Date.parse(next.ends_at) - Date.parse(next.starts_at);
    next.starts_at = new Date(Math.max(end, now)).toISOString();
    next.ends_at = new Date(Date.parse(next.starts_at) + length).toISOString();
    end = Date.parse(next.ends_at);
  }
  const session = state.chatSessions.find((item) => item.id === task.chat_session_id);
  const row = chatTaskRows(state).find((item) => item.id === task.id);
  return {
    status: 200,
    body: {
      ...row,
      ...(wasQueued && message ? { cancelled_chat_message: { chat_session_id: task.chat_session_id, message_id: message.id, content: message.content, restore_to_input: queueAction === "edit" } } : {}),
    },
    session,
  };
}
