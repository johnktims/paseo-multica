import { needsMe } from "../../shared/needs-me.ts";
// What to push to the phone for a watcher tick. Pure: no Node or Paseo imports.
import type { PushKind, PushPrefs } from "../../shared/contracts.ts";
import { actionText } from "../../shared/inbox-text.ts";
import { actorName, type RawNotification } from "../issues.ts";

// Paseo truncates longer text itself; these keep the cut ours.
const TITLE_LIMIT = 160;
const BODY_LIMIT = 500;
// More new tickets than this in one tick become one summary push (Paseo allows a burst of 10).
export const MAX_PUSHES_PER_TICK = 3;
// A notification that reappears (unarchived, unsnoozed) is not new. Only ones created after the
// previous poll, less this margin for clock skew, are pushed.
const FRESH_MARGIN_MS = 10 * 60_000;

export interface PushSnapshot {
  notifications: RawNotification[];
  polledAt: number;
}

export interface PushOpen {
  type: "screen";
  screenId: string;
  params: Record<string, string>;
}

export interface PushMessage {
  title: string;
  body: string;
  key: string;
  open: PushOpen;
}

export type PushPlan =
  | { kind: "none" }
  | { kind: "each"; notifications: RawNotification[] }
  | { kind: "summary"; notifications: RawNotification[] };

// Unread notifications that were not in the previous snapshot and were created since it.
// Never anything for the first snapshot after a start.
export function newUnread(previous: PushSnapshot | null, next: PushSnapshot): RawNotification[] {
  if (!previous) return [];
  const known = new Set(previous.notifications.map((notification) => notification.id));
  const since = previous.polledAt - FRESH_MARGIN_MS;
  return next.notifications.filter(
    (notification) =>
      !known.has(notification.id) &&
      notification.read === false &&
      Boolean(notification.issue_id) &&
      Date.parse(notification.created_at) >= since,
  );
}

// Which push setting covers a notification. Comments split on who wrote them: Multica sends an
// agent's reply as `new_comment` with actor_type `agent`. `comment` and `assigned` are older names.
export function pushKind(notification: RawNotification): PushKind {
  switch (notification.type) {
    case "mentioned":
      return "mentioned";
    case "new_comment":
    case "comment":
      return notification.actor_type === "agent" ? "agent_comment" : "member_comment";
    case "issue_assigned":
    case "assigned":
      return "issue_assigned";
    case "task_failed":
      return "task_failed";
    case "status_changed":
      return "status_changed";
    default:
      return "other";
  }
}

// `fresh` comes from newUnread. Only the kinds switched on are pushed, one push per ticket, from its
// newest wanted notification, oldest ticket first.
export function planPushes(fresh: RawNotification[], prefs: PushPrefs, facts?: (item: RawNotification) => { status?: string; assignedToMe?: boolean; end?: string }): PushPlan {
  if (!prefs.enabled) return { kind: "none" };
  const kinds = new Set(prefs.kinds);
  const wanted = fresh.filter((item) => {
    if (!kinds.has(pushKind(item))) return false;
    if (prefs.onlyNeedsMe === false) return true;
    const known = facts?.(item);
    return !known?.status || needsMe({ kind: item.type ?? "", agent: item.actor_type === "agent", ticket: !!item.issue_id, ...known }) !== null;
  });
  const newestPerTicket = new Map<string, RawNotification>();
  for (const notification of wanted) {
    const current = newestPerTicket.get(notification.issue_id!);
    if (!current || notification.created_at > current.created_at) newestPerTicket.set(notification.issue_id!, notification);
  }
  const notifications = [...newestPerTicket.values()].sort((a, b) => a.created_at.localeCompare(b.created_at));
  if (notifications.length === 0) return { kind: "none" };
  return notifications.length > MAX_PUSHES_PER_TICK ? { kind: "summary", notifications } : { kind: "each", notifications };
}

function clip(text: string, limit: number): string {
  const flat = text.trim();
  return flat.length <= limit ? flat : `${flat.slice(0, limit - 1).trimEnd()}…`;
}

// Which connection a push comes from. `connection` goes into the screen params, so tapping the push
// reads and writes through that connection. The event ID in `latest` opens a fresh view when
// another push targets the same ticket. `label` prefixes
// the title when the host has more than one connection (null otherwise).
export interface PushFrom {
  connection: string;
  label: string | null;
}

export const FROM_DEFAULT: PushFrom = { connection: "default", label: null };

const titled = (from: PushFrom, title: string) => (from.label ? `${from.label} · ${title}` : title);

// A local connection's inbox event (server/local-inbox.ts): "LW-3 · Fake agent finished", with the
// ticket title and what the agent said, opening the ticket like a Multica push. One key per event,
// so Paseo drops a repeat.
export function localPushMessage(ticket: { id: string; identifier: string; title: string }, event: { id: string; headline: string; detail: string }, from: PushFrom = FROM_DEFAULT): PushMessage {
  return {
    title: clip(titled(from, `${ticket.identifier} · ${event.headline}`), TITLE_LIMIT),
    body: clip([ticket.title, event.detail].filter(Boolean).join("\n") || "New inbox item", BODY_LIMIT),
    key: `local:${event.id}`,
    open: { type: "screen", screenId: "issue", params: { issueId: ticket.id, scope: "all", connection: from.connection, latest: event.id } },
  };
}

export interface TicketInfo {
  identifier: string;
  title: string;
}

// "LUM-12 · Reviewer replied", with the ticket title and what was said as the body. Tapping it
// opens the ticket screen the way the board does.
export function pushMessage(notification: RawNotification & { issue_identifier?: string | null }, ticket: TicketInfo | null, from: PushFrom = FROM_DEFAULT): PushMessage {
  const identifier = notification.issue_identifier || ticket?.identifier || "Multica";
  const summary = (notification.summary ?? "").trim();
  const body = [ticket?.title, summary].filter(Boolean).join("\n") || "New inbox item";
  return {
    title: clip(titled(from, `${identifier} · ${actionText(actorName(notification), notification.type ?? "")}`), TITLE_LIMIT),
    body: clip(body, BODY_LIMIT),
    key: notification.id,
    open: { type: "screen", screenId: "issue", params: { issueId: notification.issue_id!, scope: "all", connection: from.connection, latest: notification.id, ...(notification.comment_id ? { comment: notification.comment_id } : {}) } },
  };
}

// One push for a burst, linking to the ticket with the newest notification.
export function summaryMessage(notifications: (RawNotification & { issue_identifier?: string | null })[], from: PushFrom = FROM_DEFAULT): PushMessage {
  const identifiers = notifications.map((notification) => notification.issue_identifier).filter(Boolean) as string[];
  const newest = notifications[notifications.length - 1]!;
  return {
    title: titled(from, `${notifications.length} new items in your Multica inbox`),
    body: clip(identifiers.length ? identifiers.join(", ") : "New inbox items", BODY_LIMIT),
    key: `inbox-summary:${newest.id}`,
    open: { type: "screen", screenId: "issue", params: { issueId: newest.issue_id!, scope: "all", connection: from.connection, latest: newest.id, ...(newest.comment_id ? { comment: newest.comment_id } : {}) } },
  };
}
