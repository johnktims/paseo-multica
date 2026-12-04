import type { IssueCard } from "../shared/contracts.ts";

export const COLUMNS = ["backlog", "todo", "in_progress", "in_review", "blocked", "done"] as const;

export const COLUMN_LABELS: Record<string, string> = {
  backlog: "Backlog",
  todo: "Todo",
  in_progress: "In Progress",
  in_review: "In Review",
  blocked: "Blocked",
  done: "Done",
};

export function groupByCategory(issues: IssueCard[], showDone: boolean): { category: string; issues: IssueCard[] }[] {
  return COLUMNS.filter((category) => showDone || category !== "done").map((category) => ({
    category,
    issues: issues.filter((issue) => issue.statusCategory === category),
  }));
}
