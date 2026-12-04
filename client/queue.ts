import { VIEW_DEFAULTS, type IssueCard } from "../shared/contracts.ts";

export const QUEUE_ORDER = ["in_progress", "in_review", "todo", "blocked", "backlog", "done"] as const;

export const DEFAULT_QUEUE_CATEGORIES = VIEW_DEFAULTS.categories;

export function buildQueue(issues: IssueCard[], categories: string[]): IssueCard[] {
  const rank = (category: string) => QUEUE_ORDER.indexOf(category as (typeof QUEUE_ORDER)[number]);
  return issues
    .filter((issue) => categories.includes(issue.statusCategory))
    .sort((a, b) => rank(a.statusCategory) - rank(b.statusCategory) || (b.lastActivityAt ?? "").localeCompare(a.lastActivityAt ?? ""));
}

export function queuePages(index: number, length: number): { slots: number[]; currentPage: number } {
  const slots = [index - 1, index, index + 1].filter((slot) => slot >= 0 && slot <= length);
  return { slots, currentPage: slots.indexOf(index) };
}

export function categoriesIncluding(categories: string[], category: string | undefined): string[] {
  return !category || categories.includes(category) ? categories : [...categories, category];
}
