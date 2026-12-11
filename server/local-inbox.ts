// The inbox of a local (Paseo) connection (issue #90), derived from what the host's agents did, in
// the shapes the Multica inbox returns. Pure: no Node or Paseo imports, unit-tested in
// local-inbox.test.ts.
//
// An event is something that needs the owner: an agent finished a turn, asked a question (its final
// answer ends with a question mark), failed, or is waiting for a permission; or the ticket's pull
// request needs a review or has failing checks (only when the plugin already knows its state). Each
// ticket shows one row, from its newest event, so a newer event replaces the older row. Read,
// archived and snoozed are kept per ticket against the event they were set on (`InboxMark`), so a
// newer event comes in unread and in the Inbox tab, and every action can be taken back exactly.
import type { PrSummary, PushKind } from "../shared/contracts.ts";
import type { LocalAgent } from "./paseo-api.ts";
import { commentId, encodeId, finalMessage, runId, turnStatus, type Turn } from "./paseo-model.ts";

export type LocalEventKind = "agent_finished" | "agent_question" | "agent_failed" | "permission_requested" | "pr_review" | "pr_checks_failed";

export interface LocalEvent {
  // A record id: unique per event, the inbox row's notificationId.
  id: string;
  kind: LocalEventKind;
  at: string;
  actorName: string;
  actorKind: "agent" | "member";
  // The agent's id (the inbox's From filter, issue #138); null for GitHub's rows.
  actorId: string | null;
  // Line 2 of the row: "Fake agent finished: Checkout now retries twice."
  preview: string;
  // The comment the row opens at: an agent's final answer.
  commentId: string | null;
  // The push's title after the ticket key ("Fake agent finished"), and its detail line.
  headline: string;
  detail: string;
}

// A permission the agent is waiting on, as Paseo lists it (AgentPermissionRequest's fields read here).
export interface PermissionRequest {
  id: string;
  name?: string;
  kind?: string;
  title?: string;
  description?: string;
  detail?: { command?: string; filePath?: string } | null;
}

export type InboxAgent = Pick<LocalAgent, "id" | "status" | "activeTurn" | "updatedAt" | "lastError"> & {
  pendingPermissions?: PermissionRequest[] | null;
  attentionTimestamp?: string | null;
};

const LINE = 160;

function clip(text: string, limit = LINE): string {
  const flat = text.replace(/\s+/g, " ").trim();
  return flat.length > limit ? `${flat.slice(0, limit - 1).trimEnd()}…` : flat;
}

function firstLine(text: string): string {
  return clip(text.split("\n").find((line) => line.trim()) ?? "");
}

// The rule for "the agent asked a question": its final answer, once trailing Markdown and quotes
// are stripped, ends with a question mark.
export function isQuestion(text: string): boolean {
  return /\?$/.test(text.trim().replace(/[\s*_`"')\]]+$/, ""));
}

// The question itself: the last line with a question mark in it.
function questionLine(text: string): string {
  const lines = text.split("\n").filter((line) => line.includes("?"));
  return clip(lines.at(-1) ?? text);
}

const SYSTEM_ERROR = /^\[System Error\]\s*/;

function failureText(turn: Turn): string | null {
  for (const entry of turn.entries) {
    if (entry.item.type === "error") return entry.item.message ?? "Failed";
    if (entry.item.type === "assistant_message" && SYSTEM_ERROR.test(entry.item.text ?? "")) return (entry.item.text ?? "").replace(SYSTEM_ERROR, "");
  }
  return null;
}

// What a waiting permission asks, in a few words: its title, else the command or file it is about.
export function permissionText(request: PermissionRequest): string {
  return clip(request.title?.trim() || request.detail?.command || request.detail?.filePath || request.description?.trim() || request.name || "a permission");
}

export const permissionEventId = (agentId: string, requestId: string) => `${encodeId(agentId)}-p${encodeId(requestId)}`.slice(0, 100);

export function permissionEvent(agentId: string, agentName: string, request: PermissionRequest, at: string): LocalEvent {
  const what = permissionText(request);
  return {
    id: permissionEventId(agentId, request.id),
    kind: "permission_requested",
    at,
    actorName: agentName,
    actorKind: "agent",
    actorId: agentId,
    preview: `${agentName} is waiting for permission: ${what}`,
    commentId: null,
    headline: `${agentName} needs permission`,
    detail: what,
  };
}

// The event from one finished or failed turn; null for a turn still running or stopped.
export function turnEvent(agent: InboxAgent, turn: Turn, agentName: string, isLast: boolean): LocalEvent | null {
  const status = turnStatus(turn, agent, isLast);
  const at = turn.entries.at(-1)!.timestamp;
  const id = runId(agent.id, turn.firstSeq);
  if (status === "failed") {
    const why = firstLine(failureText(turn) ?? agent.lastError ?? "The run failed");
    return { id, kind: "agent_failed", at, actorName: agentName, actorKind: "agent", actorId: agent.id, preview: `${agentName} failed: ${why}`, commentId: null, headline: `${agentName} failed`, detail: why };
  }
  if (status !== "completed") return null;
  const answer = finalMessage(turn)!;
  const text = answer.item.text ?? "";
  const comment = commentId(agent.id, answer.seqStart);
  if (isQuestion(text)) {
    const question = questionLine(text);
    return { id, kind: "agent_question", at, actorName: agentName, actorKind: "agent", actorId: agent.id, preview: `${agentName} asked: ${question}`, commentId: comment, headline: `${agentName} asked a question`, detail: question };
  }
  const line = firstLine(text);
  return { id, kind: "agent_finished", at, actorName: agentName, actorKind: "agent", actorId: agent.id, preview: `${agentName} finished: ${line}`, commentId: comment, headline: `${agentName} finished`, detail: line };
}

// One agent's newest event: a permission it is waiting on, else its newest finished or failed turn
// (a turn in progress or stopped is passed over), else the error it stopped with.
export function agentEvent(agent: InboxAgent, turns: readonly Turn[], agentName: string): LocalEvent | null {
  const waiting = agent.pendingPermissions?.[0];
  if (waiting) return permissionEvent(agent.id, agentName, waiting, agent.attentionTimestamp ?? agent.updatedAt);
  for (let index = turns.length - 1; index >= 0; index--) {
    const event = turnEvent(agent, turns[index]!, agentName, index === turns.length - 1);
    if (event) return event;
  }
  if (agent.status === "error" && agent.lastError) {
    const why = firstLine(agent.lastError);
    return { id: `${encodeId(agent.id)}-e${Date.parse(agent.updatedAt) || 0}`, kind: "agent_failed", at: agent.updatedAt, actorName: agentName, actorKind: "agent", actorId: agent.id, preview: `${agentName} failed: ${why}`, commentId: null, headline: `${agentName} failed`, detail: why };
  }
  return null;
}

// The ticket's pull request, from what the plugin last learnt of it (a ticket page's PR list):
// failing checks, else waiting for a review. Draft, closed and merged PRs, and ones still running
// their checks, need nothing. `seenAt` is when the plugin first saw that state.
export function prEvent(ticketId: string, pr: PrSummary, seenAt: string): LocalEvent | null {
  if (pr.error || pr.state !== "OPEN" || pr.isDraft) return null;
  const head = encodeId(pr.headSha.slice(0, 12) || "head");
  const name = `#${pr.number}`;
  if (pr.checks.failed > 0) {
    const detail = `${pr.checks.failed} failing check${pr.checks.failed === 1 ? "" : "s"} on ${pr.repo}${name}`;
    return { id: `${encodeId(ticketId)}-pr${pr.number}-checks-${head}`.slice(0, 100), kind: "pr_checks_failed", at: seenAt, actorName: "GitHub", actorKind: "member", actorId: null, preview: `Checks failed: ${detail}`, commentId: null, headline: "Checks failed", detail };
  }
  if (pr.checks.pending > 0) return null;
  if (pr.reviewDecision === null || pr.reviewDecision === "REVIEW_REQUIRED") {
    const detail = `${pr.repo}${name}: ${clip(pr.title, 100)}`;
    return { id: `${encodeId(ticketId)}-pr${pr.number}-review-${head}`.slice(0, 100), kind: "pr_review", at: seenAt, actorName: "GitHub", actorKind: "member", actorId: null, preview: `Pull request ${name} needs your review`, commentId: null, headline: "Pull request needs your review", detail };
  }
  return null;
}

// The newest of a ticket's events (ties: the later one in the list).
export function newestEvent(events: readonly (LocalEvent | null)[]): LocalEvent | null {
  let newest: LocalEvent | null = null;
  for (const event of events) if (event && (!newest || event.at >= newest.at)) newest = event;
  return newest;
}

// ---- Read, archived, snoozed ----

// Per ticket, each against the event it was set on.
export interface InboxMark {
  read?: string;
  archived?: string;
  snoozed?: { event: string; until: string };
}

export type InboxPlace = "inbox" | "snoozed" | "archived";

export function placeOf(eventId: string, mark: InboxMark | undefined, now: number): InboxPlace {
  if (mark?.archived === eventId) return "archived";
  if (mark?.snoozed?.event === eventId && Date.parse(mark.snoozed.until) > now) return "snoozed";
  return "inbox";
}

export const isRead = (eventId: string, mark: InboxMark | undefined) => mark?.read === eventId;

const SNOOZE_MS: Record<string, number> = { "1h": 3_600_000, "3h": 3 * 3_600_000, "1d": 86_400_000, "3d": 3 * 86_400_000, "1w": 7 * 86_400_000 };

// PASEO_MULTICA_SNOOZE_SECONDS (set only by the dev harness, scripts/dev-daemon.sh) makes every
// snooze that many seconds, so a browser check can watch a snoozed row come back. `until` is a preset
// or (issue #151) a time, which must be in the future and within a year, as Multica wants.
function snoozeMs(until: string, now: number): number | undefined {
  let ms = SNOOZE_MS[until];
  if (ms === undefined) {
    const time = Date.parse(until);
    if (!Number.isFinite(time)) return undefined;
    ms = time - now;
    if (ms <= 0) throw new Error("Snooze until a time in the future");
    if (ms > 366 * 86_400_000) throw new Error("Snooze until a time within a year");
  }
  const short = Number(process.env.PASEO_MULTICA_SNOOZE_SECONDS);
  return Number.isFinite(short) && short > 0 ? short * 1000 : ms;
}

// The first snooze still running out after `now` (ms), for the live updates' timer.
export function nextSnoozeEnd(marks: Record<string, { snoozed?: { until: string } }>, now: number): number | null {
  const ends = Object.values(marks)
    .map((mark) => (mark.snoozed ? Date.parse(mark.snoozed.until) : NaN))
    .filter((at) => Number.isFinite(at) && at > now);
  return ends.length ? Math.min(...ends) : null;
}

export type InboxAction = "read" | "unread" | "done" | "unarchive" | "snooze" | "unsnooze";

// The mark after one row action on event `eventId`. Each has an exact reverse: unread after read,
// unarchive after done, unsnooze after snooze; none touches another field, and a reverse only
// clears a mark set on that same event, so Undo puts the row back as it was.
export function applyAction(mark: InboxMark | undefined, eventId: string, action: InboxAction, until: string | null, now: number): InboxMark {
  const next: InboxMark = { ...mark };
  switch (action) {
    case "read":
      next.read = eventId;
      break;
    case "unread":
      if (next.read === eventId) delete next.read;
      break;
    case "done":
      next.archived = eventId;
      break;
    case "unarchive":
      if (next.archived === eventId) delete next.archived;
      break;
    case "snooze": {
      const ms = until ? snoozeMs(until, now) : undefined;
      if (!ms) throw new Error("Snooze needs a time");
      next.snoozed = { event: eventId, until: new Date(now + ms).toISOString() };
      break;
    }
    case "unsnooze":
      if (next.snoozed?.event === eventId) delete next.snoozed;
      break;
  }
  return next;
}

export type InboxBulk = "read_all" | "archive_read" | "archive_completed" | "archive_all";

export interface BulkRow {
  ticketId: string;
  eventId: string;
  read: boolean;
  statusCategory: string;
}

// The marks a bulk action sets, over the rows in the Inbox tab (snoozed and archived ones are left
// alone), by the same rules as Multica's CLI.
export function bulkMarks(rows: readonly BulkRow[], marks: Readonly<Record<string, InboxMark>>, action: InboxBulk): Record<string, InboxMark> {
  const changed: Record<string, InboxMark> = {};
  for (const row of rows) {
    const mark = marks[row.ticketId];
    const hit =
      action === "read_all" ? !row.read : action === "archive_read" ? row.read : action === "archive_completed" ? row.statusCategory === "done" || row.statusCategory === "cancelled" : true;
    if (!hit) continue;
    changed[row.ticketId] = action === "read_all" ? { ...mark, read: row.eventId } : { ...mark, archived: row.eventId };
  }
  return changed;
}

// Marks for tickets that are gone, or whose event moved on with nothing left to keep, are dropped,
// so the store doesn't grow forever.
export function pruneMarks(marks: Readonly<Record<string, InboxMark>>, current: ReadonlyMap<string, string>, now: number): Record<string, InboxMark> {
  const kept: Record<string, InboxMark> = {};
  for (const [ticket, mark] of Object.entries(marks)) {
    const event = current.get(ticket);
    if (!event) continue;
    const next: InboxMark = {};
    if (mark.read === event) next.read = mark.read;
    if (mark.archived === event) next.archived = mark.archived;
    if (mark.snoozed?.event === event && Date.parse(mark.snoozed.until) > now) next.snoozed = mark.snoozed;
    if (Object.keys(next).length) kept[ticket] = next;
  }
  return kept;
}

// ---- Push ----

// Which push setting covers an event: a finished turn is the agent's answer (comments from
// agents), a failed one a failed run; a permission or a question waits on you. A pull request's
// state is only learnt while its ticket page is open, so those are never pushed ("other").
export function pushKindOf(kind: LocalEventKind): PushKind {
  switch (kind) {
    case "agent_finished":
      return "agent_comment";
    case "agent_failed":
      return "task_failed";
    case "agent_question":
    case "permission_requested":
      return "agent_waiting";
    case "pr_review":
    case "pr_checks_failed":
      return "other";
  }
}
