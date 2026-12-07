import type { IssueCard, IssueChange } from "../shared/contracts.ts";

export type RunMultica = (args: string[]) => Promise<unknown>;

export interface RawIssue {
  id: string;
  identifier: string;
  title: string;
  description: string | null;
  status_category: string;
  status_name: string;
  status: string;
  priority: string;
  assignee_id: string | null;
  assignee_type: string | null;
  creator_id: string | null;
  blocked_count: number;
  project_id: string | null;
  last_activity_at: string | null;
}

const PAGE_SIZE = 100;

export async function listIssues(run: RunMultica, projectId: string | null): Promise<RawIssue[]> {
  const issues: RawIssue[] = [];
  for (;;) {
    const args = ["issue", "list", "--limit", String(PAGE_SIZE), "--offset", String(issues.length)];
    if (projectId) args.push("--project", projectId);
    const page = (await run(args)) as { issues: RawIssue[]; has_more: boolean };
    issues.push(...page.issues);
    if (!page.has_more || page.issues.length === 0) return issues;
  }
}

export function toCard(issue: RawIssue, people: Map<string, string>, active = false): IssueCard {
  const assigneeName = issue.assignee_id
    ? (people.get(issue.assignee_id) ?? issue.assignee_type ?? "Unknown")
    : null;
  return {
    id: issue.id,
    identifier: issue.identifier,
    title: issue.title,
    statusCategory: issue.status_category,
    statusName: issue.status_name || issue.status,
    statusKey: issue.status,
    priority: issue.priority,
    assigneeName,
    assigneeId: issue.assignee_id,
    assigneeType: issue.assignee_type,
    creatorId: issue.creator_id ?? null,
    blockedCount: issue.blocked_count ?? 0,
    projectId: issue.project_id,
    lastActivityAt: issue.last_activity_at ?? null,
    active,
  };
}

export function updateArgs(issueId: string, change: IssueChange): string[] {
  const update = (flag: string, value: string | null) => ["issue", "update", issueId, "--no-start", `--${flag}=${value ?? ""}`];
  switch (change.kind) {
    case "priority":
      return update("priority", change.value);
    case "project":
      return update("project", change.projectId);
    case "parent":
      return update("parent", change.parentId);
    case "dueDate":
      return update("due-date", change.value);
    case "startDate":
      return update("start-date", change.value);
    case "addBlocker":
      return update("blocked-by", change.issueId);
    case "removeBlocker":
      return update("remove-blocked-by", change.issueId);
    case "addLabel":
      return ["issue", "label", "add", issueId, change.labelId];
    case "removeLabel":
      return ["issue", "label", "remove", issueId, change.labelId];
  }
}

export function assignArgs(issueId: string, agentId: string | null): string[] {
  return agentId ? ["issue", "assign", issueId, "--to-id", agentId] : ["issue", "assign", issueId, "--unassign"];
}

const SEARCH_LIMIT = "20";

export function searchArgs(query: string): string[] {
  return ["issue", "search", "--include-closed", "--limit", SEARCH_LIMIT, "--output", "json", "--", query];
}

export interface RawNotification {
  id: string;
  issue_id: string | null;
  created_at: string;
  actor_type: string | null;
  actor: string | null;
  summary: string | null;
}

export interface InboxEntry {
  issueId: string;
  notificationId: string;
  at: string;
  from: string;
  fromAgent: boolean;
  summary: string;
}

function actorName(notification: RawNotification): string {
  const name = notification.actor?.split(":").slice(1).join(":").trim();
  return name || (notification.actor_type === "agent" ? "Agent" : "Someone");
}

export function groupInbox(notifications: RawNotification[]): InboxEntry[] {
  const newest = new Map<string, RawNotification>();
  for (const notification of notifications) {
    if (!notification.issue_id) continue;
    const current = newest.get(notification.issue_id);
    if (!current || notification.created_at > current.created_at) newest.set(notification.issue_id, notification);
  }
  return [...newest.values()]
    .sort((a, b) => b.created_at.localeCompare(a.created_at))
    .map((notification) => ({
      issueId: notification.issue_id!,
      notificationId: notification.id,
      at: notification.created_at,
      from: actorName(notification),
      fromAgent: notification.actor_type === "agent",
      summary: notification.summary ?? "",
    }));
}

export type InboxAction = "read" | "done" | "snooze";

export function inboxActionArgs(issueId: string, notificationId: string, action: InboxAction, until: string | null): string[] {
  if (action === "read") return ["inbox", "read", "--issue", issueId];
  if (action === "done") return ["inbox", "archive", notificationId];
  if (!until) throw new Error("Snooze needs a time");
  return ["inbox", "snooze", notificationId, "--until", until];
}
