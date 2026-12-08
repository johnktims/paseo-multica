import { VIEW_DEFAULTS, type BoardViewName, type IssueCard } from "../shared/contracts.ts";
import type { Me } from "./assignee-filter.ts";
import { inView } from "./views.ts";

export const QUEUE_ORDER = ["in_progress", "in_review", "todo", "blocked", "backlog", "done"] as const;

export const DEFAULT_QUEUE_CATEGORIES = VIEW_DEFAULTS.categories;

export function buildQueue(issues: IssueCard[], categories: string[]): IssueCard[] {
  const rank = (category: string) => QUEUE_ORDER.indexOf(category as (typeof QUEUE_ORDER)[number]);
  return issues
    .filter((issue) => categories.includes(issue.statusCategory))
    .sort((a, b) => rank(a.statusCategory) - rank(b.statusCategory) || (b.lastActivityAt ?? "").localeCompare(a.lastActivityAt ?? ""));
}

export function wrapIndex(index: number, length: number): number {
  return length === 0 ? 0 : ((index % length) + length) % length;
}

export function queuePages(index: number, length: number): { slots: number[]; currentPage: number } {
  if (length === 0) return { slots: [], currentPage: 0 };
  if (length === 1) return { slots: [index], currentPage: 0 };
  return { slots: [wrapIndex(index - 1, length), index, wrapIndex(index + 1, length)], currentPage: 1 };
}

export function categoriesIncluding(categories: string[], category: string | undefined): string[] {
  return !category || categories.includes(category) ? categories : [...categories, category];
}

// The tickets previous / next walk through: the board's active view (All issues, My work, Working)
// of the tickets the assignee filter lets through, then the status chips, ordered as buildQueue does.
// The ticket you are on always stays, even when the view would drop it.
export function buildNavigationQueue(issues: IssueCard[], view: BoardViewName, me: Me, categories: string[], currentId: string): IssueCard[] {
  const current = issues.find((issue) => issue.id === currentId);
  return buildQueue(
    issues.filter((issue) => issue.id === currentId || inView(issue, view, me)),
    categoriesIncluding(categories, current?.statusCategory),
  );
}
