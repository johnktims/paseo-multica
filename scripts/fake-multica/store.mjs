// State shared by the fake CLI and the fake API server: one JSON file, seeded from fixtures.
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { PROFILES, seed, WORKSPACES } from "./fixtures.mjs";

// The workspace this call is for: the CLI sets it from --workspace-id or --profile, the API server
// from the X-Workspace-ID header. Unset means the default one, whose fixture set is
// FAKE_MULTICA_FIXTURES ("default" or "ops").
let selected = null;

function defaultWorkspace() {
  const variant = process.env.FAKE_MULTICA_FIXTURES === "ops" ? "ops" : "default";
  return WORKSPACES.find((workspace) => workspace.variant === variant);
}

export function selectWorkspace({ workspaceId, profile } = {}) {
  if (profile && !(profile in PROFILES)) throw new Error(`profile "${profile}" is not configured: run multica login --profile ${profile}`);
  const id = workspaceId || (profile ? PROFILES[profile] : null);
  if (!id) {
    selected = null;
    return defaultWorkspace();
  }
  const workspace = WORKSPACES.find((item) => item.id === id);
  if (!workspace) throw new Error(`workspace "${id}" not found`);
  selected = workspace;
  return workspace;
}

export function currentWorkspace() {
  return selected ?? defaultWorkspace();
}

// The default workspace keeps FAKE_MULTICA_STATE; the other one sits beside it as state-<slug>.json.
export function statePath() {
  const base = process.env.FAKE_MULTICA_STATE || join(tmpdir(), "fake-multica-state.json");
  const workspace = currentWorkspace();
  return workspace === defaultWorkspace() ? base : base.replace(/(\.json)?$/, `-${workspace.slug}.json`);
}

export function load() {
  const path = statePath();
  if (!existsSync(path)) {
    const fresh = seed(Date.now(), currentWorkspace().variant);
    // The run directories that still exist (fixtures.mjs), so the plugin's checks find them.
    for (const dir of fresh.existingWorkDirs ?? []) mkdirSync(dir, { recursive: true });
    save(fresh);
    return fresh;
  }
  return JSON.parse(readFileSync(path, "utf8"));
}

// For read-only routes of the long-running API server: the parsed state, parsed again only when the
// file changed (save() renames a new file into place). A real server reads from memory; parsing a
// 2,000-ticket state on every request made the fake, not the plugin, the cost (SWE-1465). Callers
// must not modify what it returns.
const parsed = new Map();
export function loadForRead() {
  const path = statePath();
  if (!existsSync(path)) return load();
  const { ino, size, mtimeNs, ctimeNs } = statSync(path, { bigint: true });
  const stamp = `${ino}:${size}:${mtimeNs}:${ctimeNs}`;
  const hit = parsed.get(path);
  if (hit?.stamp === stamp) return hit.state;
  const state = JSON.parse(readFileSync(path, "utf8"));
  parsed.set(path, { stamp, state });
  return state;
}

export function save(state) {
  const path = statePath();
  mkdirSync(dirname(path), { recursive: true });
  const temp = `${path}.${process.pid}.tmp`;
  writeFileSync(temp, JSON.stringify(state, null, 2));
  renameSync(temp, path);
}

// Mutations take a coarse lock so parallel CLI calls don't drop each other's writes.
export function mutate(change) {
  const lock = `${statePath()}.lock`;
  const started = Date.now();
  for (;;) {
    try {
      mkdirSync(lock);
      break;
    } catch {
      if (Date.now() - started > 5000) rmSync(lock, { recursive: true, force: true });
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 20);
    }
  }
  try {
    const state = load();
    // Like Multica, every change to a ticket counts up its revision (the event stream and the
    // plugin's ticket copy order rows by it).
    const before = new Map((state.issues ?? []).map((issue) => [issue.id, JSON.stringify(issue)]));
    const result = change(state);
    for (const issue of state.issues ?? []) {
      const old = before.get(issue.id);
      if (old && old !== JSON.stringify(issue) && JSON.parse(old).revision === issue.revision) issue.revision = (issue.revision ?? 1) + 1;
    }
    save(state);
    return result;
  } finally {
    rmSync(lock, { recursive: true, force: true });
  }
}

export function nextId(state, kind) {
  state.counter += 1;
  return `${kind}000000-0000-4000-8000-${String(state.counter).padStart(12, "0")}`;
}

export function findIssue(state, ref) {
  const issue = state.issues.find((item) => item.id === ref || item.identifier.toLowerCase() === String(ref).toLowerCase());
  if (!issue) throw new Error(`issue ref "${ref}" not found`);
  return issue;
}

export function notify(state, issueId, actorType, actorName, summary, type = "new_comment", commentId = null) {
  state.notifications.push({
    id: nextId(state, "91"),
    issue_id: issueId,
    type,
    ...(commentId ? { comment_id: commentId } : {}),
    actor_type: actorType,
    actor_id: state.agents.find((agent) => agent.name === actorName)?.id ?? null,
    actor: `${actorType}:${actorName}`,
    summary,
    read: false,
    severity: "info",
    archived: false,
    snoozed_until: null,
    created_at: new Date().toISOString(),
  });
}

export function createIssue(state, { title, description, projectId, creatorId, creatorType = "member" }) {
  const number = state.nextIssueNumber++;
  const now = new Date().toISOString();
  const issue = {
    id: nextId(state, "e1"),
    workspace_id: state.workspace_id,
    number,
    identifier: `${state.issuePrefix ?? "LUM"}-${number}`,
    title,
    description: description ?? "",
    status: "todo",
    // Empty for a built-in status, as Multica sends it (issue #153).
    status_name: "",
    status_category: "todo",
    priority: "none",
    assignee_id: null,
    assignee_type: null,
    creator_id: creatorId,
    creator_type: creatorType,
    project_id: projectId ?? null,
    parent_issue_id: null,
    labels: [],
    blocked_by: [],
    due_date: null,
    start_date: null,
    stage: null,
    properties: {},
    metadata: {},
    // Like Multica, a new ticket goes to the top of its column.
    position: Math.min(0, ...state.issues.map((item) => (typeof item.position === "number" ? item.position : 0))) - 1,
    revision: 1,
    created_at: now,
    updated_at: now,
    last_activity_at: now,
  };
  state.issues.unshift(issue);
  return issue;
}

// A ticket as `issue get`, `issue list` and GET /api/issues show it: its blockers with their keys and
// statuses, the tickets it blocks and how many open blockers it has.
export function issueView(state, issue) {
  const statusOf = (other) => state.issues.find((item) => item.id === other.id);
  const blockedBy = issue.blocked_by.map((item) => {
    const other = statusOf(item);
    return { ...item, identifier: other?.identifier ?? "?", status: other?.status ?? "todo" };
  });
  const blocking = state.issues
    .filter((other) => other.blocked_by.some((item) => item.id === issue.id))
    .map((other) => ({ id: other.id, identifier: other.identifier, status: other.status }));
  const openBlockers = blockedBy.filter((item) => item.status !== "done" && item.status !== "cancelled").length;
  return { ...issue, blocked_by: blockedBy, blocking, blocked_count: openBlockers };
}
