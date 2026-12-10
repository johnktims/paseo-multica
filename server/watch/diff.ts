// What changed between two watcher snapshots, as stream topics. Pure: no Node or Paseo imports,
// so it runs under the unit tests as is.

export interface InboxItem {
  id: string;
  issueId: string | null;
  read: boolean;
}

export interface Snapshot {
  // Unread notifications.
  inboxCount: number;
  // Active (not archived, not snoozed) notifications, read and unread.
  inbox: InboxItem[];
  // Tickets with a queued, dispatched or running agent run.
  active: string[];
  // The subset of `active` with a run whose status is running (the rest are only queued).
  running?: string[];
  // Tickets updated in the recent window, id -> updated_at. Empty when the window query failed.
  updated: Record<string, string>;
  // Your chats (issue #100), id -> what changes when a message lands or is read (chatSignature).
  // Missing where the connection has no chats, or before the first list arrived.
  chats?: Record<string, string>;
}

export const TOPICS = {
  // The inbox list or the unread count changed.
  inbox: "inbox",
  // The set of tickets with an active run changed.
  runs: "runs",
  // Some ticket's fields changed (status, assignee, title...), so board lists are stale.
  issues: "issues",
  // A chat was started, archived, got a message or was read: the chat list and its unread counts.
  chats: "chats",
} as const;

export function chatTopic(chatId: string): string {
  return `chat:${chatId}`;
}

// What the watcher compares per chat: its newest message, unread count and status.
export function chatSignature(chat: { last_message?: { created_at?: string | null } | null; unread_count?: number | null; status?: string | null; updated_at?: string | null }): string {
  return `${chat.last_message?.created_at ?? ""}|${chat.unread_count ?? 0}|${chat.status ?? ""}|${chat.updated_at ?? ""}`;
}

export function issueTopic(issueId: string): string {
  return `issue:${issueId}`;
}

function inboxSignature(snapshot: Snapshot): string {
  const items = snapshot.inbox.map((item) => `${item.id}:${item.read ? 1 : 0}`).sort();
  return `${snapshot.inboxCount}|${items.join(",")}`;
}

// Topics to announce for `next`. The first snapshot after a start (`previous` null) announces
// nothing: clients fetched their data when they mounted.
export function diffTopics(previous: Snapshot | null, next: Snapshot): string[] {
  if (!previous) return [];
  const topics = new Set<string>();

  if (inboxSignature(previous) !== inboxSignature(next)) topics.add(TOPICS.inbox);
  const known = new Set(previous.inbox.map((item) => item.id));
  for (const item of next.inbox) {
    if (!known.has(item.id) && item.issueId) topics.add(issueTopic(item.issueId));
  }

  const before = new Set(previous.active);
  const after = new Set(next.active);
  for (const id of after) if (!before.has(id)) topics.add(issueTopic(id)).add(TOPICS.runs);
  for (const id of before) if (!after.has(id)) topics.add(issueTopic(id)).add(TOPICS.runs);
  // Queued to running (or back) on a ticket that stays active.
  const wasRunning = new Set(previous.running ?? []);
  const isRunning = new Set(next.running ?? []);
  for (const id of after) if (before.has(id) && wasRunning.has(id) !== isRunning.has(id)) topics.add(issueTopic(id)).add(TOPICS.runs);

  for (const [id, at] of Object.entries(next.updated)) {
    if (previous.updated[id] !== at) topics.add(issueTopic(id)).add(TOPICS.issues);
  }

  if (previous.chats && next.chats) {
    for (const [id, signature] of Object.entries(next.chats)) {
      if (previous.chats[id] !== signature) topics.add(TOPICS.chats).add(chatTopic(id));
    }
    for (const id of Object.keys(previous.chats)) if (!(id in next.chats)) topics.add(TOPICS.chats).add(chatTopic(id));
  }

  return [...topics].sort();
}
