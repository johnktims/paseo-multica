import { VIEW_DEFAULTS, type IssueCard } from "../shared/contracts.ts";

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
