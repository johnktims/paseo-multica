import { isNoticeId } from "./notice-id.ts";
import type { InboxListEntry } from "./contracts.ts";

// The rule for "the agent asked a question": its final answer, once trailing Markdown and quotes
// are stripped, ends with a question mark.
export function isQuestion(text: string): boolean {
  return /\?$/.test(text.trim().replace(/[\s*_`"')\]]+$/, ""));
}

const comments = new Set(["new_comment", "comment", "reply", "comment_reply"]);
const changes = new Set(["agent_finished", "status_changed", "priority_changed", "due_date_changed", "start_date_changed", "assignee_changed", "reassigned", "unassigned", "reaction_added", "issue_created"]);
const local = new Set(["agent_finished", "agent_question", "agent_failed", "permission_requested", "pr_review", "pr_checks_failed"]);

export function wholeEnd(summary?: string | null): string | undefined {
  return summary?.trim() && !summary.trimEnd().endsWith("…") ? summary.slice(-300) : undefined;
}

interface EventFacts {
  kind: string;
  agent: boolean;
  ticket: boolean;
  end?: string;
  status?: string;
  assignedToMe?: boolean;
}

// A reason means Needs me. Only known routine events can return null (Updates).
export function needsMe({ kind, agent, ticket, end, status, assignedToMe }: EventFacts) {
  if (kind === "permission_requested") return "Needs permission";
  if (kind.endsWith("_failed")) return "Failed";
  if (kind === "mentioned") return "Mentioned you";
  if (kind === "issue_assigned" || kind === "assigned" || (assignedToMe && (kind === "assignee_changed" || kind === "reassigned"))) return "Assigned to you";
  if (kind === "review_requested" || kind === "pr_review") return "Review requested";
  const comment = comments.has(kind);
  const reply = comment || kind === "task_completed";
  if (kind === "agent_question" || (agent && reply && end !== undefined && isQuestion(end))) return "Asked you";
  if (!ticket) return "Notice";
  if (!agent) return comment ? "Replied" : "From a person";
  if (reply ? end === undefined : !changes.has(kind)) return "Unsorted";
  return status === "blocked" ? "Blocked" : null;
}

export type InboxEvent = NonNullable<InboxListEntry["otherUnread"]>[number];

export function sortRow(row: InboxListEntry, assignedToMe = row.assignedToMe): { event: InboxEvent; reason: ReturnType<typeof needsMe>; older: boolean } {
  const older = !row.otherUnread && !local.has(row.kind);
  const reasonFor = (item: InboxEvent) => needsMe({
    kind: item.kind,
    agent: item.actor.kind === "agent",
    ticket: !isNoticeId(row.issueId),
    status: row.status?.category,
    assignedToMe,
    // Old task_completed previews are just "Run completed", never the answer.
    end: item.end ?? (older && comments.has(item.kind) && item.preview !== "Commented" ? wholeEnd(item.preview) : undefined),
  });
  const newest = reasonFor(row);
  if (!row.read && (!newest || row.newestRead)) {
    for (const event of row.otherUnread ?? []) {
      const reason = reasonFor(event);
      if (reason) return { event, reason, older };
    }
  }
  const incomplete = !row.read && !local.has(row.kind) && (older || row.omittedUnread);
  return { event: row, reason: newest ?? (incomplete ? "Unsorted" : null), older };
}

// Reserve space for unread tickets, then restore the incoming (newest first) order.
export function inboxPage<T extends { read: boolean }>(entries: T[], limit: number): T[] {
  if (entries.length <= limit) return entries;
  let slots = limit - entries.filter((entry) => !entry.read).length;
  return entries.filter((entry) => !entry.read || slots-- > 0).slice(0, limit);
}
