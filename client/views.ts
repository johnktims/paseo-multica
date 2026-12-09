import type { BoardViewName, IssueCard } from "../shared/contracts.ts";
import { activityOf, activityRank, isBusy, isWaiting, isWorking } from "./activity.ts";
import { matchesAssignees, type Me } from "./assignee-filter.ts";

export const VIEW_LABELS: Record<BoardViewName, string> = {
  all: "All issues",
  mine: "My work",
  working: "Working",
};

// The filter button refines whichever view is active (it defaults to Everyone). A view narrows
// the board before that: All issues keeps every ticket, My work keeps tickets assigned to me or my agents,
// Working keeps tickets an agent is running on now, or waiting on you for.
export function inView(issue: IssueCard, view: BoardViewName, me: Me): boolean {
  if (view === "mine") return matchesAssignees(issue, ["me", "my-agents"], me);
  if (view === "working") return isBusy(issue);
  return true;
}

export function applyView(issues: IssueCard[], view: BoardViewName, me: Me): IssueCard[] {
  return issues.filter((issue) => inView(issue, view, me));
}

export function workingCount(issues: IssueCard[]): number {
  return issues.filter((issue) => isWorking(issue)).length;
}

export function waitingCount(issues: IssueCard[]): number {
  return issues.filter((issue) => isWaiting(issue)).length;
}

// The board's chip: "2 working", or "1 waiting · 2 working" when any agent is waiting on you.
export function workingChipText(working: number, waiting: number): string {
  if (waiting === 0) return `${working} working`;
  return working === 0 ? `${waiting} waiting` : `${waiting} waiting · ${working} working`;
}

// The emoji avatar of the agent running a ticket, if it has one.
export function agentEmojiFor(issues: IssueCard[], agentName: string | undefined): string | undefined {
  return agentName ? issues.find((issue) => issue.activity?.agentName === agentName && issue.activity.agentEmoji)?.activity?.agentEmoji : undefined;
}

// The agent to show on the "N working" chip: the one running the most tickets.
export function busiestAgent(issues: IssueCard[]): string | undefined {
  const counts = new Map<string, number>();
  for (const issue of issues) {
    const name = isBusy(issue) ? (issue.activity?.agentName ?? (issue.assigneeType === "agent" ? issue.assigneeName : null)) : null;
    if (name) counts.set(name, (counts.get(name) ?? 0) + 1);
  }
  return [...counts].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))[0]?.[0];
}

// The Working list: tickets an agent is queued or running on, or waiting on you for.
export function workingCards(cards: readonly IssueCard[]): IssueCard[] {
  return cards.filter((card) => activityOf(card) !== null);
}

// The Working list's order: tickets waiting on you first (under their own heading), then the rest;
// within each, the order given (newest first). Stable.
export function waitingFirst<T>(items: readonly T[], cardOf: (item: T) => IssueCard): T[] {
  const rank = (item: T) => (activityRank(activityOf(cardOf(item))?.state) === 0 ? 0 : 1);
  return items.map((item, index) => ({ item, index })).sort((a, b) => rank(a.item) - rank(b.item) || a.index - b.index).map(({ item }) => item);
}
