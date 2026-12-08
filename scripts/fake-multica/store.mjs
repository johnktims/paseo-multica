// State shared by the fake CLI and the fake API server: one JSON file, seeded from fixtures.
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { seed } from "./fixtures.mjs";

export function statePath() {
  return process.env.FAKE_MULTICA_STATE || join(tmpdir(), "fake-multica-state.json");
}

export function load() {
  const path = statePath();
  if (!existsSync(path)) {
    const fresh = seed();
    save(fresh);
    return fresh;
  }
  return JSON.parse(readFileSync(path, "utf8"));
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
    const result = change(state);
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

export function notify(state, issueId, actorType, actorName, summary, type = "new_comment") {
  state.notifications.push({
    id: nextId(state, "91"),
    issue_id: issueId,
    type,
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
    identifier: `LUM-${number}`,
    title,
    description: description ?? "",
    status: "todo",
    status_name: "Todo",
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
    position: number,
    revision: 1,
    created_at: now,
    updated_at: now,
    last_activity_at: now,
  };
  state.issues.push(issue);
  return issue;
}
