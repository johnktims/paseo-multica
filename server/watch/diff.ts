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
}

export const TOPICS = {
  // The inbox list or the unread count changed.
  inbox: "inbox",
  // The set of tickets with an active run changed.
  runs: "runs",
  // Some ticket's fields changed (status, assignee, title...), so board lists are stale.
  issues: "issues",
} as const;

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

  return [...topics].sort();
}
