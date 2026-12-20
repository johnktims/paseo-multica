import { download } from "./attachments.mjs";
import { bindUploads, parseMultipart, readUpload, saveUpload, uploadControl } from "./uploads.mjs";
// The few Multica HTTP routes the plugin calls directly, served from the fake state file.
// Usage: node api-server.mjs --config <path> [--port <n>]
// Listens on 127.0.0.1, then writes a throwaway multica config ({ server_url, token,
// workspace_id }) to --config so the plugin (via PASEO_MULTICA_CONFIG) talks to this server.
import { randomBytes } from "node:crypto";
import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { PROFILES } from "./fixtures.mjs";
import { createServer } from "node:http";
import { parseArgs } from "node:util";
import { createIssue, issueView, load, loadForRead, mutate, nextId, notify, selectWorkspace } from "./store.mjs";
import { attachStream } from "./stream.mjs";
import { advance, allPending, chatTaskRows, DEFAULT_REPLY_MS, bareSession, listSessions, pendingTask, readChatControl, sendMessage, takeSendControl, visibleMessages } from "./chat.mjs";

const sleep = (ms) => new Promise((done) => setTimeout(done, ms));

const { values } = parseArgs({ options: { config: { type: "string" }, port: { type: "string", default: "0" } } });
if (!values.config) {
  console.error("usage: api-server.mjs --config <path> [--port <n>]");
  process.exit(2);
}
// The web app the config names (issue #126): invented, never served; ticket links in the fixtures
// point at it ("https://app.multica.test/lumen/issues/LUM-9").
const APP_URL = "https://app.multica.test";
const token = `fake-${randomBytes(8).toString("hex")}`;

function send(response, status, body) {
  response.writeHead(status, { "Content-Type": "application/json" });
  response.end(body === undefined ? "" : JSON.stringify(body));
}

async function readBody(request) {
  let text = "";
  for await (const chunk of request) text += chunk;
  return text ? JSON.parse(text) : {};
}

async function route(request) {
  const url = new URL(request.url ?? "/", "http://localhost");
  const method = request.method;
  // The body is read first, so nothing awaits between choosing the workspace and using it.
  const body = method === "POST" || method === "PATCH" ? await readBody(request) : null;
  // Chat latency (chat-control.json) is waited out here too, before the workspace is chosen.
  const chat = url.pathname.startsWith("/api/chat/");
  const sending = chat && method === "POST" && /\/messages$/.test(url.pathname);
  const control = sending ? takeSendControl() : chat ? readChatControl() : {};
  const wait = sending ? control.delayMs : control.readDelayMs;
  if (wait) await sleep(wait);
  // Every route reads the workspace the request names, like the real server.
  selectWorkspace({ workspaceId: request.headers["x-workspace-id"] || null });
  if (chat) return chatRoute(method, url, body, control);
  if (method === "GET" && url.pathname === "/api/project-folders") {
    const state = load();
    return [200, { folders: state.folders, filed: state.filed }];
  }
  if (method === "GET" && url.pathname === "/api/inbox") {
    // The real route returns active inbox items with a severity of action_required, attention or info.
    const now = new Date().toISOString();
    return [200, load().notifications.filter((item) => !item.archived && !(item.snoozed_until && item.snoozed_until > now))];
  }
  if (method === "GET" && url.pathname === "/api/agent-task-snapshot") {
    // Like the real route: every queued, dispatched, running or waiting task in the workspace, plus
    // each agent's latest finished task. FAKE_MULTICA_NO_TASK_SNAPSHOT=1 makes it fail, to try the
    // plugin's per-agent fallback.
    if (process.env.FAKE_MULTICA_NO_TASK_SNAPSHOT === "1") return [404, { error: "not found" }];
    // Chat turns are tasks too (with a chat_session_id and no issue), as in Multica.
    const active = new Set(["queued", "dispatched", "running", "waiting_local_directory"]);
    // Ended turns write their replies first, as every chat read does (saved only when one did).
    let state = load();
    if (advance(state)) {
      state = mutate((current) => {
        advance(current);
        return current;
      });
    }
    const chatTasks = chatTaskRows(state);
    const newestFirst = [...state.runs, ...chatTasks].sort((x, y) => y.created_at.localeCompare(x.created_at));
    const latestFinished = new Map();
    for (const task of newestFirst) if (!active.has(task.status) && !latestFinished.has(task.agent_id)) latestFinished.set(task.agent_id, task);
    return [200, newestFirst.filter((task) => active.has(task.status) || latestFinished.get(task.agent_id) === task)];
  }
  if (method === "GET" && url.pathname === "/api/pins") {
    // comment-control.json's pinsDelayMs slows the pins alone (SWE-1468's navigation timings).
    const { pinsDelayMs } = readCommentControl();
    if (pinsDelayMs) await sleep(pinsDelayMs);
    return [200, load().pins];
  }
  if (method === "POST" && url.pathname === "/api/pins") {
    const { item_type: itemType, item_id: itemId } = body;
    return [201, mutate((state) => {
      if (!state.pins.some((pin) => pin.item_type === itemType && pin.item_id === itemId)) {
        state.pins.push({ item_type: itemType, item_id: itemId, position: state.pins.length });
      }
      return state.pins.at(-1);
    })];
  }
  const unpin = url.pathname.match(/^\/api\/pins\/([^/]+)\/([^/]+)$/);
  if (method === "DELETE" && unpin) {
    const [, itemType, itemId] = unpin.map(decodeURIComponent);
    mutate((state) => {
      state.pins = state.pins.filter((pin) => !(pin.item_type === itemType && pin.item_id === itemId));
    });
    return [204, undefined];
  }
  // The routes `multica issue list`, `issue comment list` and `issue pull-requests` call (issue #128),
  // with the same rows as the fake CLI. Slowed like the CLI's reads by comment-control.json's readDelayMs.
  if (method === "GET" && url.pathname === "/api/issues") return readRoute(request, url);
  if (method === "GET" && /^\/api\/issues\/[^/]+\/(comments|pull-requests)$/.test(url.pathname)) {
    // For the PR list's scan (SWE-1465): the most per-ticket reads in flight at once goes to
    // read-peak.json beside the control file (removing it starts a new count); `failCommentRoute` answers comments with a 503 after
    // `failDelayMs`, and `linkedDelayMs` slows linked PRs.
    // Removing the file starts a new count.
    const peakFile = join(controlDir(), "read-peak.json");
    activeTicketReads += 1;
    if (!existsSync(peakFile)) peakTicketReads = 0;
    if (activeTicketReads > peakTicketReads) {
      peakTicketReads = activeTicketReads;
      writeFileSync(peakFile, JSON.stringify({ peak: peakTicketReads }));
    }
    try {
      const control = readCommentControl();
      if (control.failCommentRoute && url.pathname.endsWith("/comments")) {
        await sleep(Number(control.failDelayMs ?? 0));
        return [503, { error: "comments unavailable" }];
      }
      if (control.linkedDelayMs && url.pathname.endsWith("/pull-requests")) await sleep(Number(control.linkedDelayMs));
      return await readRoute(request, url);
    } finally {
      activeTicketReads -= 1;
    }
  }
  if (method === "POST" && url.pathname === "/api/issues/quick-create") {
    const { agent_id: agentId, prompt, project_id: projectId } = body;
    return [202, mutate((state) => {
      const agent = state.agents.find((item) => item.id === agentId);
      if (!agent) return { error: "unknown agent" };
      const issue = createIssue(state, {
        title: prompt.length > 80 ? `${prompt.slice(0, 77)}...` : prompt,
        description: `Written by ${agent.name} from: "${prompt}"`,
        projectId: projectId ?? null,
        creatorId: agent.id,
        creatorType: "agent",
      });
      notify(state, issue.id, "agent", agent.name, `Created ${issue.identifier} from your Quick Create request`, "issue_created");
      return { ok: true };
    })];
  }
  return [404, { error: `fake multica API has no ${method} ${url.pathname}` }];
}

let activeTicketReads = 0;
let peakTicketReads = 0;

function controlDir() {
  return dirname(process.env.FAKE_MULTICA_STATE || join(tmpdir(), "fake-multica-state.json"));
}

async function readRoute(request, url) {
  const { readDelayMs } = readCommentControl();
  if (readDelayMs) await sleep(readDelayMs);
  selectWorkspace({ workspaceId: request.headers["x-workspace-id"] || null });
  const state = loadForRead();
  if (url.pathname === "/api/issues") return [200, listIssues(state, url.searchParams)];
  const [, ref, what] = url.pathname.match(/^\/api\/issues\/([^/]+)\/([a-z-]+)$/).map(decodeURIComponent);
  const issue = state.issues.find((item) => item.id === ref || item.identifier.toLowerCase() === ref.toLowerCase());
  if (!issue) return [404, { error: "issue not found" }];
  if (what === "comments") return [200, state.comments.filter((comment) => comment.issue_id === issue.id)];
  return [200, { pull_requests: state.pullRequests?.[issue.id] ?? [], auto_complete: { state: "off", issue_disabled: false, workspace_enabled: false, pull_request_ids: [], target_status: "" } }];
}

// GET /api/issues: limit (at most 100), offset, project_id, ids (comma-separated) and an updated_at
// window (date_field=updated_at, date_start, date_end), like the real route; { issues, total }.
function listIssues(state, params) {
  const limit = Math.min(Math.max(Number(params.get("limit") ?? 50), 1), 100);
  const offset = Math.max(Number(params.get("offset") ?? 0), 0);
  const project = params.get("project_id");
  const ids = params.get("ids") ? new Set(params.get("ids").split(",")) : null;
  const windowed = params.get("date_field") === "updated_at";
  const start = windowed && params.get("date_start") ? new Date(params.get("date_start")).toISOString() : null;
  const end = windowed && params.get("date_end") ? new Date(params.get("date_end")).toISOString() : null;
  const all = state.issues
    .filter((issue) => !project || issue.project_id === project)
    .filter((issue) => !ids || ids.has(issue.id))
    .filter((issue) => (!start || issue.updated_at >= start) && (!end || issue.updated_at < end));
  return { issues: all.slice(offset, offset + limit).map((issue) => issueView(state, issue)), total: all.length };
}

function readCommentControl() {
  const path = join(dirname(process.env.FAKE_MULTICA_STATE || join(tmpdir(), "fake-multica-state.json")), "comment-control.json");
  try {
    return existsSync(path) ? JSON.parse(readFileSync(path, "utf8")) : {};
  } catch {
    return {};
  }
}

// Multica's Chat routes (chat.mjs has the model). Each read first writes the replies of turns that
// have ended, so the scripted agent answers without a timer.
function chatRoute(method, url, body, control) {
  const path = url.pathname;
  const replyMs = Number(control.replyMs ?? readChatControl().replyMs ?? DEFAULT_REPLY_MS);
  return mutate((state) => {
    advance(state);
    const me = state.me;
    if (path === "/api/chat/sessions" || path === "/api/chat/sessions/") {
      if (method === "GET") return [200, listSessions(state, url.searchParams.get("status") === "all")];
      if (method === "POST") {
        const agent = state.agents.find((item) => item.id === body.agent_id);
        if (!agent) return [404, { error: "agent not found" }];
        if (agent.archived_at) return [400, { error: "agent is archived" }];
        const now = new Date().toISOString();
        const session = { id: nextId(state, "c2"), agent_id: agent.id, creator_id: me, title: body.title ?? "", status: "active", pinned: false, last_read_at: now, created_at: now, updated_at: now };
        state.chatSessions.push(session);
        return [201, bareSession(state, session)];
      }
    }
    if (method === "GET" && path === "/api/chat/pending-tasks") return [200, allPending(state)];
    const match = path.match(/^\/api\/chat\/sessions\/([^/]+)(\/[a-z-]+)?$/);
    const session = match && state.chatSessions.find((item) => item.id === decodeURIComponent(match[1]));
    if (!session) return [404, { error: "chat session not found" }];
    const rest = match[2] ?? "";
    if (method === "GET" && rest === "") return [200, bareSession(state, session)];
    if (method === "GET" && rest === "/messages") return [200, visibleMessages(state, session.id)];
    if (method === "GET" && rest === "/pending-task") return [200, pendingTask(state, session.id)];
    if (method === "POST" && rest === "/read") {
      session.last_read_at = new Date().toISOString();
      return [204, undefined];
    }
    if (method === "PATCH" && rest === "/archive") {
      session.status = body.archived ? "archived" : "active";
      session.updated_at = new Date().toISOString();
      return [200, bareSession(state, session)];
    }
    if (method === "POST" && rest === "/messages") {
      if (control.fail === "before") return [503, { error: "could not reach the agent queue (fake multica: chat-control fail before)" }];
      if (typeof body.content !== "string" || !body.content) return [400, { error: "content is required" }];
      if (session.status !== "active") return [400, { error: "chat session is archived" }];
      const attachmentIds = Array.isArray(body.attachment_ids) ? body.attachment_ids : [];
      if (attachmentIds.some((id) => !(state.uploads ?? []).some((item) => item.id === id))) return [400, { error: "attachment not found" }];
      const sent = sendMessage(state, session, { content: body.content, submissionId: body.submission_id ?? null }, (kind) => nextId(state, kind), replyMs);
      // SWE-1658: the uploads named go with the message (a replay already has them).
      const message = !sent.replayed && attachmentIds.length ? state.chatMessages.find((item) => item.id === sent.body.message_id) : null;
      if (message) {
        message.attachments = bindUploads(state, attachmentIds, { chat_session_id: session.id, chat_message_id: message.id });
        sent.body.attachment_ids = attachmentIds;
      }
      if (sent.replayed) console.error(`fake multica: chat message ${sent.body.message_id} was already posted under this submission id`);
      // Posted, then the connection drops: the caller can't tell it went through.
      if (control.fail === "after") return [0, sent.body];
      return [sent.status, sent.body];
    }
    return [404, { error: `fake multica API has no ${method} ${path}` }];
  });
}

const server = createServer(async (request, response) => {
  if (process.env.FAKE_MULTICA_LOG) appendFileSync(process.env.FAKE_MULTICA_LOG, `${new Date().toISOString()} api ${request.method} ${request.url}\n`);
  if (request.headers.authorization !== `Bearer ${token}`) return send(response, 401, { error: "bad token" });
  try {
    const file = /^\/api\/attachments\/([\w-]+)\/download$/.exec(request.url);
    if (file && request.method === "GET") {
      const workspace = selectWorkspace({ workspaceId: request.headers["x-workspace-id"] });
      const bytes = download(workspace.slug, file[1]) ?? ((load().uploads ?? []).some((item) => item.id === file[1]) ? readUpload(file[1]) : null);
      if (!bytes) return send(response, 404, { error: "missing file" });
      const path = join(dirname(values.config), "attachment-control.json");
      const control = existsSync(path) ? JSON.parse(readFileSync(path, "utf8")) : {};
      if (control.fail === file[1]) return send(response, 503, { error: "unavailable" });
      if (control.delayMs) await sleep(control.delayMs);
      response.writeHead(200, { "Content-Length": bytes.length });
      return response.end(bytes);
    }
    // SWE-1658: one file, multipart, answered with its attachment record.
    if (request.method === "POST" && request.url === "/api/upload-file") {
      const chunks = [];
      for await (const chunk of request) chunks.push(chunk);
      const control = uploadControl();
      if (control.delayMs) await sleep(control.delayMs);
      selectWorkspace({ workspaceId: request.headers["x-workspace-id"] || null });
      if (control.fail) return send(response, 503, { error: "storage is unavailable (fake multica: upload-control fail)" });
      const part = parseMultipart(Buffer.concat(chunks), request.headers["content-type"]);
      if (!part || part.bytes.length === 0) return send(response, 400, { error: "file is required" });
      return send(response, 200, mutate((state) => saveUpload(state, part.bytes, part.filename, nextId)));
    }
    const [status, body] = await route(request);
    // Status 0: the request was carried out, but the answer never arrives (a dropped connection).
    if (status === 0) return request.socket.destroy();
    send(response, status, body);
  } catch (error) {
    send(response, 500, { error: error.message });
  }
});

// Multica's event stream (issue #134): GET /ws, see stream.mjs.
const stopStream = attachStream(server, token);

server.listen(Number(values.port), "127.0.0.1", () => {
  const { port } = server.address();
  const state = load();
  writeFileSync(values.config, JSON.stringify({ server_url: `http://127.0.0.1:${port}`, app_url: APP_URL, token, workspace_id: state.workspace_id }, null, 2));
  // Each profile has its own config beside it, laid out like ~/.multica/profiles/<name>/config.json.
  for (const [profile, workspaceId] of Object.entries(PROFILES)) {
    const path = join(dirname(values.config), "profiles", profile, "config.json");
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, JSON.stringify({ server_url: `http://127.0.0.1:${port}`, app_url: APP_URL, token, workspace_id: workspaceId }, null, 2));
  }
  console.log(`fake multica API on http://127.0.0.1:${port}`);
});

for (const signal of ["SIGINT", "SIGTERM"]) process.on(signal, () => {
  stopStream();
  server.close(() => process.exit(0));
  // Open sockets would keep close() waiting.
  setTimeout(() => process.exit(0), 200).unref();
});
