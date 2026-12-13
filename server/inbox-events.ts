import { previewText } from "../shared/inbox-text.ts";
import { wholeEnd, type InboxEvent } from "../shared/needs-me.ts";
import { runMultica } from "./cli.ts";
import { perConnection } from "./connection.ts";
import { actorName, type InboxEntry, type RawNotification } from "./issues.ts";

const cache = perConnection<{ ends: Map<string, string | undefined>; reads: Map<string, Promise<void>> }>();
function comments() {
  let value = cache.get();
  if (!value) {
    value = { ends: new Map(), reads: new Map() };
    cache.set(value);
  }
  return value;
}

export function rememberEnds(rows: { id?: string; content: string }[] | null) {
  const { ends } = comments();
  for (const row of rows ?? []) if (row.id && row.content) ends.set(row.id, row.content.slice(-300));
}

// Share ticket and PR reads with the watcher and the list. Only cut replies need a
// lookup. A failed/slow read leaves the end unknown until the next list request.
export async function commentEnds(rows: RawNotification[]) {
  const { ends, reads } = comments();
  const tickets = new Map<string, { oldest: number; ids: Set<string> }>();
  for (const row of rows) {
    if (!row.issue_id || !row.comment_id || row.actor_type !== "agent" || wholeEnd(row.summary) || ends.has(row.comment_id)) continue;
    const at = Date.parse(row.created_at);
    if (!Number.isFinite(at)) continue;
    const ticket = tickets.get(row.issue_id) ?? { oldest: at, ids: new Set<string>() };
    ticket.oldest = Math.min(ticket.oldest, at);
    ticket.ids.add(row.comment_id);
    tickets.set(row.issue_id, ticket);
  }
  const queue = [...tickets];
  const deadline = Date.now() + 2_000;
  async function worker() {
    while (queue.length && Date.now() < deadline) {
      const [id, { oldest, ids }] = queue.shift()!;
      let pending = reads.get(id);
      if (!pending) {
        // --since is exclusive and, unlike the default list, includes replies in
        // resolved threads. Allow a little lag between comment and notification.
        const since = new Date(oldest - 5_000).toISOString();
        pending = runMultica(["issue", "comment", "list", id, "--since", since], Math.max(1, Math.min(1_000, deadline - Date.now())))
          .then((data) => {
            rememberEnds(data as { id: string; content: string }[]);
            // A successful lookup may omit a deleted reply. Keep it Unsorted
            // without polling for it. A later ticket read can still fill it in.
            for (const key of ids) if (!ends.has(key)) ends.set(key, undefined);
          })
          .catch(() => {})
          .finally(() => reads.delete(id));
        reads.set(id, pending);
      }
      await pending;
    }
  }
  await Promise.all(Array.from({ length: Math.min(queue.length, 4) }, worker));
  return (row: RawNotification) => wholeEnd(row.summary) ?? (row.comment_id ? ends.get(row.comment_id) : undefined);
}

const OTHER_UNREAD_LIMIT = 20;

export async function inboxEvidence(entries: InboxEntry[], raw: RawNotification[], avatars: Map<string, string | null>) {
  const newest = new Map(entries.map((entry) => [entry.notificationId, entry.issueId]));
  const shown = new Set(newest.values());
  const byTicket = new Map<string, RawNotification[]>();
  const omitted = new Set<string>();
  for (const row of [...raw].sort((a, b) => (b.created_at ?? "").localeCompare(a.created_at ?? ""))) {
    const id = newest.get(row.id) ?? row.issue_id;
    if (!id || !shown.has(id) || (!newest.has(row.id) && row.read !== false)) continue;
    const group = byTicket.get(id) ?? [];
    if (group.length === OTHER_UNREAD_LIMIT + 1) omitted.add(id);
    else group.push(row);
    byTicket.set(id, group);
  }
  const end = await commentEnds([...byTicket.values()].flat());
  function event(row: RawNotification): InboxEvent {
    const agent = row.actor_type === "agent";
    return {
      notificationId: row.id, commentId: row.comment_id ?? null, kind: row.type ?? "", at: row.created_at, read: false,
      actor: { name: actorName(row), kind: agent ? "agent" : "member", id: row.actor_id, emoji: agent && row.actor_id ? avatars.get(row.actor_id) ?? null : null },
      preview: previewText(row.type ?? "", row.summary ?? ""), end: end(row),
    };
  }
  return (id: string) => {
    const [first, ...others] = byTicket.get(id)!;
    return { newestRead: first.read !== false, end: end(first), otherUnread: others.map(event), omittedUnread: omitted.has(id) };
  };
}

// Per connection: each profile is its own user.
const myUserId = perConnection<Promise<string>>();

export function currentUserId(): Promise<string> {
  let pending = myUserId.get();
  if (!pending) {
    pending = (runMultica(["user", "profile", "get"]) as Promise<{ id: string }>).then((profile) => profile.id);
    myUserId.set(pending);
    pending.catch(() => myUserId.clear());
  }
  return pending;
}
