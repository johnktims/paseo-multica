import { sortRow } from "../shared/needs-me.ts";
import { INBOX_BULK_ACTIONS, type InboxFilterCatalog, type InboxListEntry } from "../shared/contracts.ts";
import { initials } from "./activity.ts";
import { SNOOZE_FORMAT, timeAgo } from "./format.ts";
import { whenText } from "./snooze-times.ts";

export const TAB_LABELS = { inbox: "Inbox", snoozed: "Snoozed", archived: "Archived" } as const;

export const EMPTY_TEXT = {
  inbox: { title: "You're all caught up", hint: "Notifications and agent updates appear here." },
  snoozed: { title: "Nothing snoozed", hint: "" },
  archived: { title: "No archived notifications", hint: "" },
} as const;

// Rows there, none matching (issue #138): not "all caught up".
export const FILTERED_EMPTY = { title: "No notifications match these filters", action: "Clear filters" } as const;

export interface InboxRow {
  reason?: string | null;
  olderInbox?: boolean;
  changedSide?: boolean;
  issueId: string;
  notificationId: string;
  commentId: string | null;
  identifier: string;
  title: string;
  unread: boolean;
  activity: NonNullable<InboxListEntry["activity"]> | null;
  preview: string;
  // The notification's kind (Multica's type, or a local connection's event), for the Type filter.
  kind: string;
  actorName: string;
  actorKind: "agent" | "member";
  // Null from an older host, or for an actor with no id (a local connection's GitHub rows).
  actorId: string | null;
  project: { id: string; name: string } | null;
  // The ticket's fields the filters read (issue #138); empty from an older host.
  labels: { name: string; color: string }[];
  assignee: { kind: "agent" | "member"; id: string; name: string } | null;
  priority: string;
  dueDate: string | null;
  // From a host on an older plugin, whose rows lack the fields above (client/inbox-filter.ts).
  legacy: boolean;
  actorInitials: string;
  emoji: string | null;
  status: { name: string; category: string } | null;
  age: string;
  // When the newest notification arrived, for merging several hosts' lists.
  at: string;
  // A local chat's row (a permission its agent asks, issue #106): it opens that chat.
  chatId?: string;
}

// A row in the list the navigation shows, which may hold several hosts' inboxes.
export interface HostRow extends InboxRow {
  hostId: string;
  // The host's connection the row came from (null: its default one).
  connection: string | null;
  // Unique across hosts and connections: the same ticket id can't clash between two Multica servers.
  key: string;
}

// Whether two copies of a row draw the same (a refetch builds new objects for every row): fields
// compared by value, so a live update re-renders only the row it changed.
export function sameRow<Row extends object>(a: Row, b: Row): boolean {
  if (a === b) return true;
  const keys = Object.keys(a) as (keyof Row)[];
  if (keys.length !== Object.keys(b).length) return false;
  for (const key of keys) {
    const x = a[key];
    const y = b[key];
    if (x === y) continue;
    if (x === null || y === null || typeof x !== "object" || typeof y !== "object") return false;
    if (JSON.stringify(x) !== JSON.stringify(y)) return false;
  }
  return true;
}

export function rowKey(hostId: string, issueId: string, connection: string | null = null): string {
  return connection ? `${hostId}/${connection}:${issueId}` : `${hostId}:${issueId}`;
}

export function tagRows(hostId: string, rows: InboxRow[], connection: string | null = null): HostRow[] {
  return rows.map((row) => ({ ...row, hostId, connection, key: rowKey(hostId, row.issueId, connection) }));
}

// "just now", "5m", "3h", "2d".
export function sortInbox<T extends { at: string }>(entries: T[]): T[] {
  return [...entries].sort((a, b) => b.at.localeCompare(a.at));
}

export function toRows(entries: InboxListEntry[], now = Date.now(), split = false, me?: InboxFilterCatalog["me"]): InboxRow[] {
  const seen = new Set<string>();
  return sortInbox(entries).flatMap((entry) => {
    if (seen.has(entry.issueId)) return [];
    seen.add(entry.issueId);
    const mine = entry.assignedToMe ?? (!!me && me.kind === entry.assignee?.kind && me.id === entry.assignee.id);
    const sorted = split ? sortRow(entry, mine) : null;
    const event = sorted?.event ?? entry;
    return [
      {
        issueId: entry.issueId,
        ...(sorted && { reason: sorted.reason, olderInbox: sorted.older }),
        notificationId: event.notificationId,
        commentId: event.commentId,
        identifier: entry.identifier,
        title: entry.title,
        unread: !entry.read,
        activity: entry.activity,
        // "Snoozed until 4:12 PM", "… until tomorrow, 9:00 AM", "… until Sat, 9:00 AM": as the choice said.
        preview: entry.snoozedUntil ? `Snoozed until ${whenText(new Date(entry.snoozedUntil), new Date(now), SNOOZE_FORMAT).replace(/^Tomorrow/, "tomorrow")}` : event.preview,
        kind: event.kind,
        actorName: event.actor.name,
        actorKind: event.actor.kind,
        actorId: event.actor.id ?? null,
        project: entry.project ?? null,
        labels: entry.labels ?? [],
        assignee: entry.assignee ?? null,
        priority: entry.priority ?? "none",
        dueDate: entry.dueDate ?? null,
        legacy: entry.labels === undefined,
        actorInitials: initials(event.actor.name),
        emoji: event.actor.emoji,
        status: entry.status,
        age: timeAgo(entry.at, { now }),
        at: entry.at,
        ...(entry.chatId ? { chatId: entry.chatId } : {}),
      },
    ];
  });
}

// A change of side doesn't pull the row out from under the reader. Keep the
// comment they opened even after the read mark clears the ticket's unread history.
// Never send the stale row in a bulk action on its former side.
export function keepSide(rows: HostRow[], needs: boolean, kept: Map<string, HostRow>): HostRow[] {
  return rows.flatMap((row) => {
    if (Boolean(row.reason) === needs) {
      kept.set(row.key, row);
      return [row];
    }
    const previous = kept.get(row.key);
    return previous && Boolean(previous.reason) === needs ? [{ ...previous, unread: row.unread, changedSide: true }] : [];
  });
}

export function unreadCount(rows: { unread: boolean }[]): number {
  return rows.filter((row) => row.unread).length;
}

// Tickets with something unread in an Inbox list: what the rail's badge shows.
export function unreadEntries(entries: readonly InboxListEntry[]): number {
  return entries.filter((entry) => !entry.read).length;
}

// The same list after a bulk action over some tickets (issue #138: the filtered rows only).
export function afterRows(entries: InboxListEntry[], issueIds: ReadonlySet<string>, action: "read" | "archive"): InboxListEntry[] {
  if (action === "archive") return entries.filter((entry) => !issueIds.has(entry.issueId));
  return entries.map((entry) => (issueIds.has(entry.issueId) ? { ...entry, read: true } : entry));
}

// The same list after an action, so it can update before the server answers.
export function afterAction(entries: InboxListEntry[], issueId: string, action: "read" | "unread" | "remove"): InboxListEntry[] {
  if (action === "remove") return entries.filter((entry) => entry.issueId !== issueId);
  return entries.map((entry) => (entry.issueId === issueId ? { ...entry, read: action === "read" } : entry));
}

export type BulkAction = (typeof INBOX_BULK_ACTIONS)[number]["action"];

const CLOSED = new Set(["done", "cancelled"]);

// What a bulk action leaves in the Inbox tab, mirroring the CLI's own rules.
export function afterBulk(entries: InboxListEntry[], action: BulkAction): InboxListEntry[] {
  switch (action) {
    case "read_all":
      return entries.map((entry) => ({ ...entry, read: true }));
    case "archive_read":
      return entries.filter((entry) => !entry.read);
    case "archive_completed":
      return entries.filter((entry) => !(entry.status && CLOSED.has(entry.status.category)));
    case "archive_all":
      return [];
  }
}

// After archiving or snoozing an open ticket: the row now in its place, else the one before it.
export function nextAfter<Row>(rows: Row[], id: string, idOf: (row: Row) => string = (row) => (row as { issueId: string }).issueId): Row | null {
  const index = rows.findIndex((row) => idOf(row) === id);
  if (index === -1) return null;
  return rows[index + 1] ?? rows[index - 1] ?? null;
}

export type RowAction = "read" | "unread" | "snooze" | "archive" | "unsnooze" | "unarchive";

// What a row's menu offers on each tab.
// `snoozable`: false for a notification on no ticket (issue #157), which Multica can't snooze.
export function menuActions(tab: keyof typeof TAB_LABELS, unread: boolean, snoozable = true): RowAction[] {
  if (tab === "snoozed") return ["unsnooze"];
  if (tab === "archived") return ["unarchive"];
  return snoozable ? [unread ? "read" : "unread", "snooze", "archive"] : [unread ? "read" : "unread", "archive"];
}

export const ROW_ACTION_LABELS: Record<RowAction, string> = {
  read: "Mark as read",
  unread: "Mark as unread",
  snooze: "Snooze",
  archive: "Archive",
  unsnooze: "Unsnooze",
  unarchive: "Unarchive",
};

// Bulk actions that only make sense with something to act on, and the one that asks first.
export function bulkNeedsConfirm(action: BulkAction): boolean {
  return action === "archive_all";
}

// Swiping either way reveals the action. An already open row can close by dragging it back.
export const SWIPE_REVEAL = 80;
const SWIPE_OPEN_AT = 40;

export function swipeOffset(startOffset: number, dx: number): number {
  const sign = Math.sign(startOffset || dx);
  return sign * Math.max(0, Math.min(SWIPE_REVEAL, sign * (startOffset + dx))) || 0;
}

export function settleSwipe(offset: number, velocityX: number, direction = Math.sign(offset || velocityX)): number {
  if (direction * velocityX <= -0.5) return 0;
  if (direction * velocityX >= 0.5 || Math.abs(offset) >= SWIPE_OPEN_AT) return direction * SWIPE_REVEAL;
  return 0;
}

export function isHorizontalDrag(dx: number, dy: number, startX = Infinity): boolean {
  return startX >= 32 && Math.abs(dx) > 8 && Math.abs(dx) > Math.abs(dy) * 1.5;
}

// What a row's Pressable does. A tap opens the ticket, unless a swipe just ended (the drag is not a
// tap) or the Archive button is showing (the tap closes it instead). A long press opens the row menu.
export function rowPressHandlers(row: { swiped(): boolean; swipeOpen: boolean; onOpen(): void; onMenu(): void; onSwipeOpen(open: boolean): void }) {
  return {
    onPress() {
      if (row.swiped()) return;
      if (row.swipeOpen) row.onSwipeOpen(false);
      else row.onOpen();
    },
    onLongPress: row.onMenu,
  };
}
