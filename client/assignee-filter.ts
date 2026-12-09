import { VIEW_DEFAULTS, type IssueCard } from "../shared/contracts.ts";

export interface Me {
  userId: string;
  agentIds: string[];
  // A local (Paseo) connection (issue #96): no teammates, so no "Me" and no "mine"/"others" split.
  // Its tickets are assigned to an agent (a provider and model) or to no one (drafts, and
  // workspaces whose agent was unassigned).
  local?: boolean;
}

// The one "Unassigned" chip on a local connection. Older saved filters with either of the Multica
// unassigned keys still match.
export const LOCAL_UNASSIGNED = "unassigned";

export const DEFAULT_ASSIGNEE_FILTER = VIEW_DEFAULTS.assignees;

// null means Everyone.
export function matchesAssignees(issue: IssueCard, selected: string[] | null, me: Me): boolean {
  if (selected === null) return true;
  if (me.local) {
    if (!issue.assigneeId) return selected.includes(LOCAL_UNASSIGNED) || selected.includes("unassigned-mine") || selected.includes("unassigned-others");
    // "my-agents" is the My work view: every agent on a local host is the user's.
    return selected.includes(`id:${issue.assigneeId}`) || selected.includes("my-agents");
  }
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
  if (me.local) {
    // One chip per agent (provider and model) on the board, then Unassigned.
    const agents = new Map<string, string>();
    // A card names the provider ("Claude"); its id is "provider/model", so the model is added.
    for (const issue of issues) {
      if (!issue.assigneeId) continue;
      const slash = issue.assigneeId.indexOf("/");
      const name = issue.assigneeName ?? issue.assigneeId.slice(0, slash > 0 ? slash : undefined);
      agents.set(issue.assigneeId, slash > 0 ? `${name} · ${issue.assigneeId.slice(slash + 1)}` : name);
    }
    return [...[...agents].sort((a, b) => a[1].localeCompare(b[1]) || a[0].localeCompare(b[0])).map(([id, label]) => ({ key: `id:${id}`, label })), { key: LOCAL_UNASSIGNED, label: "Unassigned" }];
  }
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
