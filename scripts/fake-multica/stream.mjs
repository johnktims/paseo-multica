// The fake's event stream (issue #134), in the shape the plugin's client expects from Multica:
// GET /ws?workspace_id=<id> upgraded to a WebSocket, the first frame
// {"type":"auth","payload":{"token":…}} answered {"type":"auth_ack"}, then the workspace's events as
// {"type": "<area>:<what>", "actor_type", "actor_id", "payload"}, a WebSocket ping every 54 s, and
// {"type":"ping"} answered {"type":"pong"}.
//
// Events come from the state files: whoever writes (the fake CLI, this server's routes, the
// scripted chat agent and runs below), the server compares the state with the last one it saw and
// sends what changed. stream-control.json beside the state file steers it (re-read when it
// changes): {"drop": true} drops every socket once, {"stall": true} goes silent (no events, no
// pongs, no pings; events meanwhile are lost) until removed, {"duplicate": true} sends every event
// twice, {"replay": n} sends the last n events again once, {"refuse": true} refuses new sockets
// with HTTP 503, {"delayMs": n} delays each event, {"pingMs": n} sets the ping interval, and
// {"runMs": n} makes ticket runs queued from then on start within 300 ms and finish n ms later with
// a reply and an inbox item (they stay queued otherwise; the fixtures' runs are left alone).
import { existsSync, readFileSync, rmSync, watch, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, join } from "node:path";
import { WORKSPACES } from "./fixtures.mjs";
import { advance } from "./chat.mjs";
import { issueView, load, mutate, nextId, notify, selectWorkspace } from "./store.mjs";
import { acceptUpgrade, refuseUpgrade } from "./ws.mjs";

const AUTH_TIMEOUT_MS = 10_000;
const DEFAULT_PING_MS = 54_000;
const RUN_START_MS = 300;
const REPLAY_KEEP = 50;

function stateDir() {
  return dirname(process.env.FAKE_MULTICA_STATE || join(tmpdir(), "fake-multica-state.json"));
}

function controlPath() {
  return join(stateDir(), "stream-control.json");
}

function readControl() {
  try {
    return existsSync(controlPath()) ? JSON.parse(readFileSync(controlPath(), "utf8")) : {};
  } catch {
    return {};
  }
}

const strip = (row, fields) => {
  const copy = { ...row };
  for (const field of fields) delete copy[field];
  return JSON.stringify(copy);
};

const byId = (list) => new Map((list ?? []).map((item) => [item.id, item]));

// What changed between two states of one workspace, as Multica's events.
export function stateEvents(previous, next) {
  const events = [];
  const member = { actor_type: "member", actor_id: next.me };
  const system = { actor_type: "system", actor_id: "" };
  const push = (type, payload, actor = member) => events.push({ type, ...actor, payload });

  const before = byId(previous.issues);
  const after = byId(next.issues);
  for (const issue of next.issues) {
    const old = before.get(issue.id);
    if (!old) {
      push("issue:created", { issue: issueView(next, issue) });
      continue;
    }
    const labelsChanged = JSON.stringify(old.labels ?? []) !== JSON.stringify(issue.labels ?? []);
    const volatile = ["labels", "revision", "updated_at", "last_activity_at"];
    if (labelsChanged) push("issue_labels:changed", { issue_id: issue.id, issue_revision: issue.revision ?? null, labels: issue.labels ?? [] });
    if (strip(old, volatile) !== strip(issue, volatile)) {
      push("issue:updated", {
        issue: issueView(next, issue),
        status_changed: old.status !== issue.status,
        assignee_changed: old.assignee_id !== issue.assignee_id || old.assignee_type !== issue.assignee_type,
        priority_changed: old.priority !== issue.priority,
        title_changed: old.title !== issue.title,
        description_changed: old.description !== issue.description,
        prev_status: old.status,
        prev_priority: old.priority,
        prev_assignee_id: old.assignee_id,
        prev_assignee_type: old.assignee_type,
      });
    }
  }
  for (const issue of previous.issues) if (!after.has(issue.id)) push("issue:deleted", { issue_id: issue.id, project_id: issue.project_id ?? null });

  const ticket = (id) => after.get(id) ?? before.get(id);
  const oldComments = byId(previous.comments);
  const newComments = byId(next.comments);
  for (const comment of next.comments ?? []) {
    const old = oldComments.get(comment.id);
    const issue = ticket(comment.issue_id);
    const extra = { issue_status: issue?.status ?? null, issue_title: issue?.title ?? null, issue_assignee_id: issue?.assignee_id ?? null, issue_assignee_type: issue?.assignee_type ?? null, issue_revision: issue?.revision ?? null };
    const actor = { actor_type: comment.author_type, actor_id: comment.author_id };
    if (!old) push("comment:created", { comment, ...extra }, actor);
    else if (JSON.stringify(old) !== JSON.stringify(comment)) push("comment:updated", { comment, issue_revision: extra.issue_revision }, actor);
  }
  for (const comment of previous.comments ?? []) if (!newComments.has(comment.id)) push("comment:deleted", { comment_id: comment.id, issue_id: comment.issue_id });

  const oldActivities = byId(previous.activities);
  for (const entry of next.activities ?? []) {
    if (oldActivities.has(entry.id)) continue;
    const { issue_id: issueId, ...rest } = entry;
    push("activity:created", { issue_id: issueId, entry: rest });
  }

  // Runs, ticket and chat turns alike: one event per status change.
  const runEvent = { queued: "task:queued", dispatched: "task:dispatch", running: "task:running", completed: "task:completed", failed: "task:failed", cancelled: "task:cancelled" };
  const oldRuns = byId(previous.runs);
  for (const run of next.runs ?? []) {
    if (oldRuns.get(run.id)?.status === run.status || !runEvent[run.status]) continue;
    push(runEvent[run.status], { task_id: run.id, agent_id: run.agent_id, issue_id: run.issue_id, status: run.status }, system);
  }
  const sessions = byId(next.chatSessions);
  const oldTasks = byId(previous.chatTasks);
  for (const task of next.chatTasks ?? []) {
    if (oldTasks.get(task.id)?.status === task.status || !runEvent[task.status]) continue;
    push(runEvent[task.status], { task_id: task.id, agent_id: sessions.get(task.chat_session_id)?.agent_id ?? null, issue_id: "", chat_session_id: task.chat_session_id, status: task.status }, system);
  }

  const oldItems = byId(previous.notifications);
  for (const item of next.notifications ?? []) {
    const old = oldItems.get(item.id);
    const base = { item_id: item.id, issue_id: item.issue_id, recipient_id: next.me };
    if (!old) {
      if (!item.archived) push("inbox:new", { item: { ...item, recipient_id: next.me, recipient_type: "member", workspace_id: next.workspace_id } }, { actor_type: item.actor_type ?? "", actor_id: item.actor_id ?? "" });
      continue;
    }
    if (old.read !== item.read) push(item.read ? "inbox:read" : "inbox:unread", base);
    if (old.archived !== item.archived) push(item.archived ? "inbox:archived" : "inbox:unarchived", base);
    if (old.snoozed_until !== item.snoozed_until) push(item.snoozed_until ? "inbox:snoozed" : "inbox:unsnoozed", { ...base, ...(item.snoozed_until ? { snoozed_until: item.snoozed_until } : {}) });
  }

  const oldMessages = byId(previous.chatMessages);
  for (const message of next.chatMessages ?? []) {
    if (oldMessages.has(message.id)) continue;
    if (message.role === "user") push("chat:message", { chat_session_id: message.chat_session_id, message_id: message.id, role: "user", content: message.content, task_id: message.task_id, created_at: message.created_at });
    else push("chat:done", { chat_session_id: message.chat_session_id, task_id: message.task_id, message_id: message.id, content: message.content, elapsed_ms: message.elapsed_ms, created_at: message.created_at, message_kind: "message" }, system);
  }
  const oldSessions = byId(previous.chatSessions);
  for (const session of next.chatSessions ?? []) {
    const old = oldSessions.get(session.id);
    if (!old) continue;
    if (old.last_read_at !== session.last_read_at) push("chat:session_read", { chat_session_id: session.id });
    if (old.status !== session.status || old.title !== session.title) push("chat:session_updated", { chat_session_id: session.id, title: session.title, status: session.status, updated_at: session.updated_at });
  }

  const oldProjects = byId(previous.projects);
  for (const project of next.projects ?? []) {
    const old = oldProjects.get(project.id);
    if (!old) push("project:created", { project });
    else if (JSON.stringify(old) !== JSON.stringify(project)) push("project:updated", { project });
  }
  return events;
}

// Scripted ticket runs (`runMs`): queued runs start, running ones finish with a reply comment and an
// inbox item for you. Returns whether anything changed.
export function advanceRuns(state, runMs, since = 0, now = Date.now()) {
  let changed = false;
  for (const run of state.runs ?? []) {
    if (Date.parse(run.created_at) < since) continue;
    if (run.status === "queued" && now - Date.parse(run.created_at) >= RUN_START_MS) {
      run.status = "running";
      run.started_at = run.dispatched_at = new Date(now).toISOString();
      changed = true;
    } else if (run.status === "running" && run.started_at && now - Date.parse(run.started_at) >= runMs) {
      run.status = "completed";
      run.completed_at = new Date(now).toISOString();
      const agent = state.agents.find((item) => item.id === run.agent_id);
      const issue = state.issues.find((item) => item.id === run.issue_id);
      if (agent && issue) {
        const at = new Date(now).toISOString();
        const reply = `Done with ${issue.identifier} (run ${run.id.slice(-4)}).`;
        const commentId = nextId(state, "71");
        state.comments.push({ id: commentId, issue_id: issue.id, parent_id: null, author_type: "agent", author_id: agent.id, content: reply, type: "comment", attachments: [], reactions: [], created_at: at, updated_at: at, source_task_id: run.id });
        notify(state, issue.id, "agent", agent.name, reply, "new_comment", commentId);
      }
      changed = true;
    }
  }
  return changed;
}

// The next moment a scripted run or chat turn changes state (ms from now), or null.
function nextChange(state, runMs, since, now) {
  const times = [];
  for (const task of state.chatTasks ?? []) {
    if (task.status === "completed" || task.status === "failed") continue;
    times.push(Date.parse(task.status === "queued" ? task.starts_at : task.ends_at));
  }
  if (runMs) {
    for (const run of state.runs ?? []) {
      if (Date.parse(run.created_at) < since) continue;
      if (run.status === "queued") times.push(Date.parse(run.created_at) + RUN_START_MS);
      else if (run.status === "running" && run.started_at) times.push(Date.parse(run.started_at) + runMs);
    }
  }
  const valid = times.filter((time) => Number.isFinite(time));
  return valid.length ? Math.max(0, Math.min(...valid) - now) : null;
}

// Serves /ws on `server`. `token` is the fake config's.
export function attachStream(server, token) {
  // Per workspace id: its open sockets and the last state the events were worked out from.
  const spaces = new Map();
  let control = readControl();
  // Scripted runs cover the runs queued after `runMs` was set.
  let runsSince = control.runMs ? Date.now() : Infinity;
  const recent = [];
  let pingTimer = null;
  let tickTimer = null;

  const space = (id) => {
    let entry = spaces.get(id);
    if (!entry) spaces.set(id, (entry = { peers: new Set(), last: null }));
    return entry;
  };

  const sendTo = (peers, frame) => {
    if (control.stall) return;
    const text = JSON.stringify(frame);
    const times = control.duplicate ? 2 : 1;
    const out = () => {
      for (const peer of peers) for (let i = 0; i < times; i++) peer.send(text);
    };
    if (control.delayMs) setTimeout(out, control.delayMs);
    else out();
  };

  // Loads a workspace's state (by id), the way the routes do.
  const loadSpace = (id) => {
    selectWorkspace({ workspaceId: id });
    const state = load();
    selectWorkspace({});
    return state;
  };

  function scan() {
    for (const [id, entry] of spaces) {
      if (entry.last === null) continue;
      let next;
      try {
        next = loadSpace(id);
      } catch {
        continue;
      }
      const previous = entry.last;
      entry.last = next;
      if (!previous) continue;
      for (const event of stateEvents(previous, next)) {
        recent.push({ id, event });
        if (recent.length > REPLAY_KEEP) recent.shift();
        sendTo(entry.peers, event);
      }
    }
    schedule();
  }

  // Wakes up when a scripted turn or run is due, writes it (which the watch below turns into events).
  function schedule() {
    if (tickTimer) clearTimeout(tickTimer);
    tickTimer = null;
    const now = Date.now();
    let soonest = null;
    for (const entry of spaces.values()) {
      const wait = entry.last ? nextChange(entry.last, control.runMs, runsSince, now) : null;
      if (wait !== null && (soonest === null || wait < soonest)) soonest = wait;
    }
    if (soonest === null) return;
    tickTimer = setTimeout(() => {
      tickTimer = null;
      for (const [id, entry] of spaces) {
        if (entry.last === null) continue;
        selectWorkspace({ workspaceId: id });
        try {
          mutate((state) => {
            advance(state);
            if (control.runMs) advanceRuns(state, control.runMs, runsSince);
          });
        } finally {
          selectWorkspace({});
        }
      }
      scan();
    }, Math.min(soonest + 5, 2_147_000_000));
  }

  function onControl() {
    const before = control.runMs;
    control = readControl();
    if (control.runMs && !before) runsSince = Date.now();
    const once = {};
    if (control.drop) {
      once.drop = true;
      for (const entry of spaces.values()) for (const peer of entry.peers) peer.destroy();
    }
    if (control.replay) {
      once.replay = true;
      for (const { id, event } of recent.slice(-Number(control.replay))) sendTo(spaces.get(id)?.peers ?? [], event);
    }
    if (Object.keys(once).length) {
      const rest = { ...control };
      for (const key of Object.keys(once)) delete rest[key];
      control = rest;
      if (Object.keys(rest).length) writeFileSync(controlPath(), JSON.stringify(rest));
      else rmSync(controlPath(), { force: true });
    }
    if (control.runMs) for (const workspace of WORKSPACES) space(workspace.id).last ??= safeLoad(loadSpace, workspace.id);
    startPings();
    schedule();
  }

  function startPings() {
    if (pingTimer) clearInterval(pingTimer);
    pingTimer = setInterval(() => {
      if (control.stall) return;
      for (const entry of spaces.values()) for (const peer of entry.peers) peer.ping();
    }, Number(control.pingMs) || DEFAULT_PING_MS);
    pingTimer.unref?.();
  }
  startPings();

  let pending = null;
  const watcher = watch(stateDir(), (_kind, name) => {
    const file = String(name ?? "");
    if (file === basename(controlPath())) return onControl();
    if (!/^state.*\.json$/.test(file) && file !== basename(process.env.FAKE_MULTICA_STATE || "")) return;
    if (pending) return;
    pending = setTimeout(() => {
      pending = null;
      scan();
    }, 5);
  });
  // Scripted runs work with nobody connected too (the poll-only plugin sees them).
  if (control.runMs) {
    for (const workspace of WORKSPACES) space(workspace.id).last ??= safeLoad(loadSpace, workspace.id);
    schedule();
  }

  server.on("upgrade", (request, socket) => {
    const url = new URL(request.url ?? "/", "http://localhost");
    if (url.pathname !== "/ws") return refuseUpgrade(socket, 404, { error: "not found" });
    if (control.refuse) return refuseUpgrade(socket, 503, { error: "stream refused (fake multica: stream-control refuse)" });
    const workspaceId = url.searchParams.get("workspace_id");
    if (!workspaceId) return refuseUpgrade(socket, 400, { error: "workspace_id or workspace_slug required" });
    if (!WORKSPACES.some((workspace) => workspace.id === workspaceId)) return refuseUpgrade(socket, 404, { error: "workspace not found" });
    if (process.env.FAKE_MULTICA_LOG) {
      try {
        writeFileSync(process.env.FAKE_MULTICA_LOG, `${new Date().toISOString()} api WS /ws\n`, { flag: "a" });
      } catch {
        // Logging is best effort.
      }
    }
    const peer = acceptUpgrade(request, socket);
    let authed = false;
    const authTimer = setTimeout(() => {
      if (authed) return;
      peer.send(JSON.stringify({ error: "auth timeout or read error" }));
      peer.close();
    }, AUTH_TIMEOUT_MS);
    peer.on("ping", (payload) => {
      if (!control.stall) peer.pong(payload);
    });
    peer.on("message", (text) => {
      let frame;
      try {
        frame = JSON.parse(text);
      } catch {
        frame = null;
      }
      if (!authed) {
        clearTimeout(authTimer);
        if (frame?.type !== "auth") {
          peer.send(JSON.stringify({ error: "expected auth message as first frame" }));
          return peer.destroy();
        }
        if (frame.payload?.token !== token) {
          peer.send(JSON.stringify({ error: "invalid token" }));
          return peer.destroy();
        }
        authed = true;
        const entry = space(workspaceId);
        entry.last ??= safeLoad(loadSpace, workspaceId);
        entry.peers.add(peer);
        peer.send(JSON.stringify({ type: "auth_ack" }));
        schedule();
        return;
      }
      if (control.stall) return;
      if (frame?.type === "ping") return peer.send(JSON.stringify({ type: "pong" }));
      if (frame?.type === "subscribe" || frame?.type === "unsubscribe") {
        const scope = frame.payload?.scope;
        const ok = scope === "chat" || scope === "task";
        return peer.send(JSON.stringify({ type: ok ? `${frame.type}_ack` : "subscribe_error", payload: { scope: scope ?? "", id: frame.payload?.id ?? "", ...(ok ? {} : { error: scope ? "unknown_scope" : "invalid payload" }) } }));
      }
    });
    peer.on("close", () => {
      clearTimeout(authTimer);
      const entry = spaces.get(workspaceId);
      entry?.peers.delete(peer);
      // Nobody listening: stop following the state (scripted runs keep it followed).
      if (entry && entry.peers.size === 0 && !control.runMs) entry.last = null;
    });
  });

  return () => {
    watcher.close();
    if (pingTimer) clearInterval(pingTimer);
    if (tickTimer) clearTimeout(tickTimer);
  };
}

function safeLoad(loadSpace, id) {
  try {
    return loadSpace(id);
  } catch {
    return null;
  }
}
