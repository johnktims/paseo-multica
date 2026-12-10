import type { IssueCard } from "../shared/contracts.ts";

const DESKTOP_COLUMN_WIDTH = 280;
const NARROW_COLUMN_WIDTH = 260;
export const COLUMN_GAP = 12;

// Four columns at the wide width (plus their gaps) is what a board needs before 280 px is worth it.
export function columnWidthFor(boardWidth: number): number {
  return boardWidth > 0 && boardWidth < 4.2 * (DESKTOP_COLUMN_WIDTH + COLUMN_GAP - 4) ? NARROW_COLUMN_WIDTH : DESKTOP_COLUMN_WIDTH;
}

// Below the wide width a card's age drops the word "Updated" ("6m ago"), so it stays on one line.
export function shortCardAge(columnWidth: number): boolean {
  return columnWidth < DESKTOP_COLUMN_WIDTH;
}

// How many columns are cut off or out of sight to the right of the visible part.
export function columnsToRight(scrollX: number, viewWidth: number, contentWidth: number, columnWidth: number): number {
  if (viewWidth <= 0 || contentWidth <= 0) return 0;
  const hidden = contentWidth - (scrollX + viewWidth);
  return hidden > 4 ? Math.ceil((hidden - 4) / (columnWidth + COLUMN_GAP)) : 0;
}

export const COLUMNS = ["backlog", "todo", "in_progress", "in_review", "blocked", "done"] as const;

export const COLUMN_LABELS: Record<string, string> = {
  backlog: "Backlog",
  todo: "Todo",
  in_progress: "In Progress",
  in_review: "In Review",
  blocked: "Blocked",
  done: "Done",
};

// Cards drawn per board column at first (issue #128): Multica's own board loads 50 a column; 30 fill
// more than three screens. Scrolling near the end draws BOARD_STEP more per column at a time, small
// enough that adding them doesn't hold up a frame for long.
export const BOARD_PAGE = 30;
export const BOARD_STEP = 10;
// ...drawn a couple per column per frame, so no frame waits on a batch of new cards.
export const BOARD_TRICKLE = 2;

export function groupByCategory(issues: IssueCard[], showDone: boolean): { category: string; issues: IssueCard[] }[] {
  return COLUMNS.filter((category) => showDone || category !== "done").map((category) => ({
    category,
    issues: issues.filter((issue) => issue.statusCategory === category),
  }));
}
