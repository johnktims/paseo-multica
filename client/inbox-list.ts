import type { InboxListEntry } from "../shared/contracts.ts";
import { waitedFor } from "./format.ts";

export const FILTER_LABELS = { inbox: "Inbox", snoozed: "Snoozed", archived: "Archived" } as const;

const VERBS: Record<string, string> = {
  comment: "replied",
  mentioned: "mentioned you",
  status_changed: "changed the status",
  assigned: "assigned it to you",
  reassigned: "reassigned it",
  priority_changed: "changed the priority",
  due_date_changed: "changed the due date",
  review_requested: "asked for your review",
};

export function actionText(from: string, kind: string): string {
  return `${from} ${VERBS[kind] ?? "updated it"}`;
}

export interface InboxRow {
  issueId: string;
  notificationId: string;
  identifier: string;
  title: string;
  unread: boolean;
  running: boolean;
  actionRequired: boolean;
  who: string;
  age: string;
}

export function sortInbox<T extends { at: string }>(entries: T[]): T[] {
  return [...entries].sort((a, b) => b.at.localeCompare(a.at));
}

export function toRows(entries: InboxListEntry[], now = Date.now()): InboxRow[] {
  const seen = new Set<string>();
  return sortInbox(entries).flatMap((entry) => {
    if (seen.has(entry.card.id)) return [];
    seen.add(entry.card.id);
    return [
      {
        issueId: entry.card.id,
        notificationId: entry.notificationId,
        identifier: entry.card.identifier,
        title: entry.card.title,
        unread: !entry.read,
        running: entry.card.active === true,
        actionRequired: entry.actionRequired,
        who: actionText(entry.from, entry.kind),
        age: waitedFor(entry.at, now),
      },
    ];
  });
}

export function unreadCount(rows: InboxRow[]): number {
  return rows.filter((row) => row.unread).length;
}

// The same row after an action, so the list can update before the server answers.
export function afterAction(entries: InboxListEntry[], issueId: string, action: "read" | "unread" | "remove"): InboxListEntry[] {
  if (action === "remove") return entries.filter((entry) => entry.card.id !== issueId);
  return entries.map((entry) => (entry.card.id === issueId ? { ...entry, read: action === "read", actionRequired: action === "read" ? false : entry.actionRequired } : entry));
}
