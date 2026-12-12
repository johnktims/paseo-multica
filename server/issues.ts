import type { IssueCard, IssueChange } from "../shared/contracts.ts";
import { isNoticeId, noticeInboxId } from "../shared/contracts.ts";
import { previewText } from "../shared/inbox-text.ts";

export type RunMultica = (args: string[]) => Promise<unknown>;

export interface RawIssue {
  id: string;
  identifier: string;
  title: string;
  description: string | null;
  status_category: string;
  // Empty on the real server for the built-in statuses: see statusLabel.
  status_name: string;
  status: string;
  priority: string;
  assignee_id: string | null;
  assignee_type: string | null;
  creator_id: string | null;
  blocked_count: number;
  project_id: string | null;
  last_activity_at: string | null;
  updated_at?: string | null;
  labels?: { id: string; name: string; color: string }[] | null;
  due_date?: string | null;
}

export interface ProjectInfo {
  title: string;
  icon: string | null;
}

// Project names and icons for the cards, from one `project list` call.
export function projectInfo(projects: { id: string; title: string; icon?: string | null }[]): Map<string, ProjectInfo> {
  return new Map(projects.map((project) => [project.id, { title: project.title, icon: project.icon?.trim() || null }]));
}

const PAGE_SIZE = 100;

export async function listIssues(run: RunMultica, projectId: string | null, fields: string | null = null): Promise<RawIssue[]> {
  const issues: RawIssue[] = [];
  for (;;) {
    const args = ["issue", "list", "--limit", String(PAGE_SIZE), "--offset", String(issues.length)];
    if (projectId) args.push("--project", projectId);
    if (fields) args.push("--fields", fields);
    const page = (await run(args)) as { issues: RawIssue[]; has_more: boolean };
    issues.push(...page.issues);
    if (!page.has_more || page.issues.length === 0) return issues;
  }
}

// A ticket's status as the picker names it. Multica leaves `status_name` empty for the built-in
// statuses (issue #153), so the name comes from the workspace's catalog (`issue-status list`), then
// from the key in words ("in_review" -> "In review").
export function statusLabel(issue: { status: string; status_name?: string | null }, statusNames: Map<string, string> = new Map()): string {
  if (issue.status_name) return issue.status_name;
  const known = statusNames.get(issue.status);
  if (known) return known;
  const spaced = issue.status.replace(/_/g, " ").trim();
  return spaced.charAt(0).toUpperCase() + spaced.slice(1);
}

// `activity` is the ticket's entry from issueActivity, if it has an active run.
export function toCard(issue: RawIssue, people: Map<string, string>, activity: IssueCard["activity"] | null = null, projects?: Map<string, ProjectInfo>, emojis: Map<string, string> = new Map(), statusNames: Map<string, string> = new Map()): IssueCard {
  const assigneeName = issue.assignee_id
    ? (people.get(issue.assignee_id) ?? issue.assignee_type ?? "Unknown")
    : null;
  return {
    id: issue.id,
    identifier: issue.identifier,
    title: issue.title,
    statusCategory: issue.status_category,
    statusName: statusLabel(issue, statusNames),
    statusKey: issue.status,
    priority: issue.priority,
    assigneeName,
    ...(issue.assignee_type === "agent" && issue.assignee_id && emojis.has(issue.assignee_id) ? { assigneeEmoji: emojis.get(issue.assignee_id) } : {}),
    assigneeId: issue.assignee_id,
    assigneeType: issue.assignee_type,
    creatorId: issue.creator_id ?? null,
    blockedCount: issue.blocked_count ?? 0,
    projectId: issue.project_id,
    lastActivityAt: issue.last_activity_at ?? null,
    active: Boolean(activity),
    ...(activity ? { activity } : {}),
    ...(projects && { projectName: issue.project_id ? (projects.get(issue.project_id)?.title ?? null) : null, projectIcon: issue.project_id ? (projects.get(issue.project_id)?.icon ?? null) : null }),
    labels: (issue.labels ?? []).map(({ id, name, color }) => ({ id, name, color })),
    updatedAt: issue.updated_at ?? issue.last_activity_at ?? null,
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
    case "title":
      return update("title", change.value);
    // The text goes on stdin (updateIssue), so it is taken verbatim and never read as a flag.
    case "description":
      return ["issue", "update", issueId, "--no-start", "--description-stdin"];
  }
}

// `issue create`: priority "none" is Multica's default, so it is not passed.
export function createArgs(input: { title: string; projectId: string | null; status?: string | null; assigneeId?: string | null; priority?: string | null }): string[] {
  return [
    "issue",
    "create",
    `--title=${input.title}`,
    ...(input.projectId ? [`--project=${input.projectId}`] : []),
    ...(input.status ? [`--status=${input.status}`] : []),
    ...(input.assigneeId ? [`--assignee-id=${input.assigneeId}`] : []),
    ...(input.priority && input.priority !== "none" ? [`--priority=${input.priority}`] : []),
  ];
}

// Multica refuses a new ticket whose title matches an open one (ignoring case and spacing) unless
// told otherwise: "Active duplicate issue exists: LUM-12 <title> (status: todo). Set
// allow_duplicate=true or use --allow-duplicate to create another." Said plainly, or null.
export function duplicateRefusal(message: string): string | null {
  const match = /Active duplicate issue exists: (\S+) .*?\(status: ([^)]+)\)/s.exec(message);
  if (!match) return null;
  return `${match[1]} already has this title and is still open (${match[2].replace(/_/g, " ")}). Change the title to create another.`;
}

export function assignArgs(issueId: string, agentId: string | null): string[] {
  return agentId ? ["issue", "assign", issueId, "--to-id", agentId] : ["issue", "assign", issueId, "--unassign"];
}

export const SEARCH_LIMIT = 20;
export const SEARCH_MAX_LIMIT = 50;

// `multica issue search` matches titles, descriptions and comment bodies, and a bare number or a
// key ("412", "LUM-412") matches that ticket's number. Done and cancelled tickets only with
// --include-closed. The query goes after "--" so one starting with "-" stays a query; runMultica puts
// its own flags (connection, --output) before it.
export function searchArgs(query: string, options: { includeClosed?: boolean; limit?: number } = {}): string[] {
  const limit = Math.min(Math.max(Math.trunc(options.limit ?? SEARCH_LIMIT), 1), SEARCH_MAX_LIMIT);
  return ["issue", "search", ...(options.includeClosed === false ? [] : ["--include-closed"]), "--limit", String(limit), "--", query];
}

export interface RawNotification {
  id: string;
  issue_id: string | null;
  // The ticket's title, or the notification's own for one on no ticket ("Quick create failed").
  title?: string | null;
  issue_identifier?: string | null;
  comment_id?: string | null;
  // The ticket's project, as `inbox list --output json` gives it.
  issue_project_id?: string | null;
  type?: string | null;
  created_at: string;
  actor_type: string | null;
  actor_id?: string | null;
  actor: string | null;
  summary: string | null;
  read?: boolean;
  severity?: string | null;
}

// `multica inbox list --snoozed` lists the snoozed tickets, not their notifications: one row each,
// { id (the notification), issue_id, issue_identifier, title, snoozed_at, snoozed_until, updates },
// with no time, type, actor or read state (Multica 0.14.1).
export interface RawSnoozed {
  id: string;
  issue_id: string | null;
  issue_identifier?: string | null;
  snoozed_at?: string | null;
  snoozed_until?: string | null;
  updates?: number | null;
}

// A snoozed ticket as a notification row: the time you snoozed it stands in for the notification's,
// and you are the one who did it. Rows that already look like notifications pass through.
export function fromSnoozed(rows: (RawSnoozed & Partial<RawNotification>)[]): RawNotification[] {
  return rows.map((row) => ({
    ...row,
    issue_id: row.issue_id,
    created_at: row.created_at ?? row.snoozed_at ?? row.snoozed_until ?? "",
    type: row.type ?? "snoozed",
    actor_type: row.actor_type ?? "member",
    actor: row.actor ?? "member:You",
    summary: row.summary ?? null,
    read: row.read ?? !(row.updates && row.updates > 0),
  }));
}

// `multica inbox list --output json` has no severity field; only the HTTP route behind it (GET /api/inbox)
// does. Joins that route's severities onto the CLI rows by notification id. Rows the route does not
// return (archived, snoozed) keep no severity.
export function withSeverity(notifications: RawNotification[], apiItems: unknown): RawNotification[] {
  if (!Array.isArray(apiItems)) return notifications;
  const severity = new Map<string, string>();
  for (const item of apiItems as { id?: unknown; severity?: unknown }[]) {
    if (typeof item?.id === "string" && typeof item.severity === "string") severity.set(item.id, item.severity);
  }
  return notifications.map((notification) => ({ ...notification, severity: severity.get(notification.id) ?? notification.severity }));
}

export interface InboxEntry {
  issueId: string;
  identifier: string;
  notificationId: string;
  commentId: string | null;
  at: string;
  actorName: string;
  actorKind: "agent" | "member";
  actorId: string | null;
  summary: string;
  kind: string;
  read: boolean;
  projectId: string | null;
  // A notification on no ticket (its issueId is noticeInboxId): its own title.
  ticketless?: { title: string };
}

export function actorName(notification: RawNotification): string {
  const name = notification.actor?.split(":").slice(1).join(":").trim();
  return name || (notification.actor_type === "agent" ? "Agent" : "Someone");
}

// One entry per ticket, from its newest notification. The ticket is unread while any of its
// notifications is. A notification on no ticket (issue #157) is an entry of its own.
export function groupInbox(notifications: RawNotification[]): InboxEntry[] {
  const newest = new Map<string, RawNotification>();
  const unread = new Set<string>();
  const keyOf = (notification: RawNotification) => notification.issue_id || noticeInboxId(notification.id);
  for (const notification of notifications) {
    const key = keyOf(notification);
    if (notification.read === false) unread.add(key);
    const current = newest.get(key);
    if (!current || (notification.created_at ?? "") > (current.created_at ?? "")) newest.set(key, notification);
  }
  return [...newest.values()]
    .sort((a, b) => (b.created_at ?? "").localeCompare(a.created_at ?? ""))
    .map((notification) => ({
      issueId: keyOf(notification),
      identifier: notification.issue_identifier ?? "",
      notificationId: notification.id,
      commentId: notification.comment_id ?? null,
      at: notification.created_at ?? "",
      actorName: actorName(notification),
      actorKind: notification.actor_type === "agent" ? "agent" : "member",
      actorId: notification.actor_id ?? null,
      summary: notification.summary ?? "",
      kind: notification.type ?? "",
      read: !unread.has(keyOf(notification)),
      projectId: notification.issue_project_id ?? null,
      ...(notification.issue_id ? {} : { ticketless: { title: notification.title?.trim() || previewText(notification.type ?? "", "") } }),
    }));
}

export type InboxFilter = "inbox" | "snoozed" | "archived";

export function inboxListArgs(filter: InboxFilter): string[] {
  return filter === "inbox" ? ["inbox", "list"] : ["inbox", "list", `--${filter}`];
}

export type InboxBulk = "read_all" | "archive_read" | "archive_completed" | "archive_all";

export function inboxBulkArgs(action: InboxBulk): string[] {
  switch (action) {
    case "read_all":
      return ["inbox", "read", "--all", "--yes"];
    case "archive_read":
      return ["inbox", "archive", "--read", "--yes"];
    case "archive_completed":
      return ["inbox", "archive", "--completed", "--yes"];
    case "archive_all":
      return ["inbox", "archive", "--all", "--yes"];
  }
}

export type InboxAction = "read" | "unread" | "done" | "unarchive" | "snooze" | "unsnooze";

// A bulk action over some tickets (issue #138): reading or archiving one notification reads or
// archives every notification on its ticket, and the CLI takes several ids in one call.
export function inboxRowsArgs(action: "read" | "archive", notificationIds: readonly string[]): string[] {
  return ["inbox", action, ...notificationIds];
}

// `--until`: a preset ("1h", "1d") as it is, a time as RFC 3339 in UTC (what the CLI takes).
export function snoozeUntilArg(until: string): string {
  if (/^\d+[mhdw]$/.test(until)) return until;
  const time = Date.parse(until);
  if (!Number.isFinite(time)) throw new Error(`Can't snooze until "${until}"`);
  return new Date(time).toISOString().replace(/\.\d{3}Z$/, "Z");
}

export function inboxActionArgs(issueId: string, notificationId: string, action: InboxAction, until: string | null): string[] {
  // A notification on no ticket: read by its own id; Multica snoozes only tickets.
  if (isNoticeId(issueId) && (action === "snooze" || action === "unsnooze")) throw new Error("Only a notification on a ticket can be snoozed");
  switch (action) {
    case "read":
      return isNoticeId(issueId) ? ["inbox", "read", notificationId] : ["inbox", "read", "--issue", issueId];
    case "unread":
      return ["inbox", "unread", notificationId];
    case "done":
      return ["inbox", "archive", notificationId];
    case "unarchive":
      return ["inbox", "unarchive", notificationId];
    case "unsnooze":
      return ["inbox", "unsnooze", notificationId];
    case "snooze":
      if (!until) throw new Error("Snooze needs a time");
      return ["inbox", "snooze", notificationId, "--until", snoozeUntilArg(until)];
  }
}
