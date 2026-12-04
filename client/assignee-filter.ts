import type { IssueCard } from "../shared/contracts.ts";

export interface Me {
  userId: string;
  agentIds: string[];
}

export const DEFAULT_ASSIGNEE_FILTER = ["me", "my-agents", "unassigned-mine"];

export function matchesAssignees(issue: IssueCard, selected: string[], me: Me): boolean {
  if (!issue.assigneeId) {
    const createdByMe = issue.creatorId === me.userId || me.agentIds.includes(issue.creatorId ?? "");
    return selected.includes(createdByMe ? "unassigned-mine" : "unassigned-others");
  }
  if (issue.assigneeId === me.userId) return selected.includes("me");
  if (me.agentIds.includes(issue.assigneeId)) return selected.includes("my-agents");
  return selected.includes(`id:${issue.assigneeId}`);
}

export function assigneeOptions(issues: IssueCard[], me: Me): { key: string; label: string }[] {
  const others = new Map<string, string>();
  for (const issue of issues) {
    if (!issue.assigneeId || issue.assigneeId === me.userId || me.agentIds.includes(issue.assigneeId)) continue;
    others.set(issue.assigneeId, issue.assigneeName ?? "Unknown");
  }
  return [
    { key: "me", label: "Me" },
    { key: "my-agents", label: "My agents" },
    { key: "unassigned-mine", label: "Unassigned · mine" },
    { key: "unassigned-others", label: "Unassigned · others" },
    ...[...others].sort((a, b) => a[1].localeCompare(b[1])).map(([id, label]) => ({ key: `id:${id}`, label })),
  ];
}
