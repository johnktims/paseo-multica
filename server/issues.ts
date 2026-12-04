import type { IssueCard } from "../shared/contracts.ts";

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

export function toCard(issue: RawIssue, people: Map<string, string>): IssueCard {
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
  };
}

export function assignArgs(issueId: string, agentId: string | null): string[] {
  return agentId ? ["issue", "assign", issueId, "--to-id", agentId] : ["issue", "assign", issueId, "--unassign"];
}

const SEARCH_LIMIT = "20";

export function searchArgs(query: string): string[] {
  return ["issue", "search", "--include-closed", "--limit", SEARCH_LIMIT, "--output", "json", "--", query];
}
