import { VIEW_DEFAULTS, type IssueCard } from "../shared/contracts.ts";

export interface Me {
  userId: string;
  agentIds: string[];
}

export const DEFAULT_ASSIGNEE_FILTER = VIEW_DEFAULTS.assignees;

// null means Everyone.
export function matchesAssignees(issue: IssueCard, selected: string[] | null, me: Me): boolean {
  if (selected === null) return true;
  if (!issue.assigneeId) {
    const createdByMe = issue.creatorId === me.userId || me.agentIds.includes(issue.creatorId ?? "");
    return selected.includes(createdByMe ? "unassigned-mine" : "unassigned-others");
  }
  if (issue.assigneeId === me.userId) return selected.includes("me");
  if (me.agentIds.includes(issue.assigneeId)) return selected.includes("my-agents");
  return selected.includes(`id:${issue.assigneeId}`);
}

// The chips that read as selected: every option while the filter is Everyone.
export function selectedKeys(selected: string[] | null, options: { key: string }[]): string[] {
  return selected ?? options.map((option) => option.key);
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
