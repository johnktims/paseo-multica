// What a frame of Multica's event stream (issue #134) means for the plugin. Pure: no Node or Paseo
// imports, so it runs under the unit tests as is.
//
// The stream, as observed on a running server: one WebSocket at `/ws?workspace_id=<id>`, the token
// in the first frame (`{"type":"auth","payload":{"token":…}}`, answered `{"type":"auth_ack"}`), then
// every event of the workspace as `{"type": "<area>:<what>", "actor_type", "actor_id", "payload"}`.
// Frames carry no sequence number, so nothing can be resumed: after a reconnect the watcher polls once.
import type { RawIssue } from "../issues.ts";
import { issueTopic, TOPICS } from "./diff.ts";

export interface StreamFrame {
  type: string;
  actor_type?: string;
  actor_id?: string;
  payload?: Record<string, unknown> | null;
}

// What to do for one frame.
export interface FramePlan {
  // A full ticket row to put in the ticket copy (created or updated).
  issue?: RawIssue;
  // A ticket that no longer exists.
  removed?: string;
  // The labels of a ticket, at its new revision.
  labels?: { issueId: string; labels: unknown[]; revision: number | null };
  // Parts of the watcher's snapshot to read again (one call each, coalesced).
  inbox?: boolean;
  runs?: boolean;
  chats?: boolean;
  // Project names on cards changed.
  names?: boolean;
  // Topics for the clients straight away (things the snapshot doesn't hold: comments, the timeline).
  topics: string[];
  // Repeats of the same event are dropped by this key (null: always applied; those plans are
  // idempotent anyway, being reads of the current state).
  key: string | null;
}

const str = (value: unknown): string | null => (typeof value === "string" && value ? value : null);
const num = (value: unknown): number | null => (typeof value === "number" && Number.isFinite(value) ? value : null);
const obj = (value: unknown): Record<string, unknown> | null => (value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : null);

// Run states a task event moves a run to; the watcher reads the task snapshot again for them.
const RUN_EVENTS = new Set(["task:queued", "task:dispatch", "task:running", "task:completed", "task:failed", "task:cancelled", "task:waiting", "task:timeout"]);

// Null for frames the plugin has no use for (a run's transcript lines, usage, subscribers, ...).
export function planFrame(frame: StreamFrame): FramePlan | null {
  const payload = obj(frame.payload) ?? {};
  const type = frame.type;
  const issueId = str(payload.issue_id);
  switch (type) {
    case "issue:created":
    case "issue:updated": {
      const issue = obj(payload.issue);
      const id = str(issue?.id);
      if (!issue || !id) return null;
      return { issue: issue as unknown as RawIssue, topics: [TOPICS.issues, issueTopic(id)], key: `issue:${id}:${num(issue.revision) ?? str(issue.updated_at) ?? ""}` };
    }
    case "issue:deleted":
      return issueId ? { removed: issueId, topics: [TOPICS.issues, issueTopic(issueId)], key: `${type}:${issueId}` } : null;
    case "issue_labels:changed":
      if (!issueId) return null;
      return {
        labels: { issueId, labels: Array.isArray(payload.labels) ? payload.labels : [], revision: num(payload.issue_revision) },
        topics: [TOPICS.issues, issueTopic(issueId)],
        key: `${type}:${issueId}:${num(payload.issue_revision) ?? JSON.stringify(payload.labels ?? [])}`,
      };
    case "comment:created":
    case "comment:updated": {
      const comment = obj(payload.comment);
      const id = str(comment?.id);
      const ticket = str(comment?.issue_id) ?? issueId;
      if (!id || !ticket) return null;
      return { topics: [issueTopic(ticket)], key: `comment:${id}:${num(comment!.revision) ?? str(comment!.updated_at) ?? ""}` };
    }
    case "comment:deleted": {
      const id = str(payload.comment_id);
      return issueId ? { topics: [issueTopic(issueId)], key: `${type}:${id ?? ""}:${issueId}` } : null;
    }
    case "activity:created": {
      const entry = obj(payload.entry);
      return issueId ? { topics: [issueTopic(issueId)], key: `${type}:${str(entry?.id) ?? JSON.stringify(entry)}` } : null;
    }
    case "project:created":
    case "project:updated":
    case "project:deleted":
      return { names: true, topics: [TOPICS.issues], key: null };
  }
  if (RUN_EVENTS.has(type)) {
    // A chat turn starting or ending changes the chat list (its "replying" state, the reply).
    return { runs: true, ...(str(payload.chat_session_id) ? { chats: true } : {}), topics: [], key: null };
  }
  if (type.startsWith("inbox:")) return { inbox: true, topics: [], key: null };
  // The chat list's signatures (diff.ts) announce `chats` and `chat:<id>` for what changed.
  if (type.startsWith("chat:")) return { chats: true, topics: [], key: null };
  return null;
}

// The `ws(s)://…/ws?workspace_id=…` address for a server URL.
export function streamUrl(serverUrl: string, workspaceId: string): string {
  const url = new URL(serverUrl);
  url.protocol = url.protocol === "https:" ? "wss:" : "ws:";
  url.pathname = `${url.pathname.replace(/\/+$/, "")}/ws`;
  url.search = `?workspace_id=${encodeURIComponent(workspaceId)}`;
  url.hash = "";
  return url.toString();
}

// Remembers the last `size` event keys, to drop repeats.
export class SeenKeys {
  private readonly keys = new Set<string>();
  private readonly size: number;
  constructor(size = 500) {
    this.size = size;
  }
  // True the first time a key is seen.
  add(key: string): boolean {
    if (this.keys.has(key)) return false;
    this.keys.add(key);
    if (this.keys.size > this.size) this.keys.delete(this.keys.values().next().value as string);
    return true;
  }
}
