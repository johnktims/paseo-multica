import type { BoardViewName, IssueCard } from "../shared/contracts.ts";
import { isWorking } from "./activity.ts";
import { matchesAssignees, type Me } from "./assignee-filter.ts";

export const VIEW_LABELS: Record<BoardViewName, string> = {
  all: "All issues",
  mine: "My work",
  working: "Working",
};

// A view narrows the cards the assignee filter (the filter button's chips) lets through:
// All issues keeps them all, My work keeps tickets assigned to me or my agents,
// Working keeps tickets an agent is running on now.
export function inView(issue: IssueCard, view: BoardViewName, me: Me): boolean {
  if (view === "mine") return matchesAssignees(issue, ["me", "my-agents"], me);
  if (view === "working") return isWorking(issue);
  return true;
}

export function applyView(issues: IssueCard[], view: BoardViewName, me: Me): IssueCard[] {
  return issues.filter((issue) => inView(issue, view, me));
}

export function workingCount(issues: IssueCard[]): number {
  return issues.filter((issue) => isWorking(issue)).length;
}

// The agent to show on the "N working" chip: the one running the most tickets.
export function busiestAgent(issues: IssueCard[]): string | undefined {
  const counts = new Map<string, number>();
  for (const issue of issues) {
    const name = isWorking(issue) ? (issue.activity?.agentName ?? (issue.assigneeType === "agent" ? issue.assigneeName : null)) : null;
    if (name) counts.set(name, (counts.get(name) ?? 0) + 1);
  }
  return [...counts].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))[0]?.[0];
}
