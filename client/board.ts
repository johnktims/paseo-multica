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

// Cards drawn per board column at first (issue #128): 12 fill a tall screen, so the board (and coming
// back to it) draws only what shows; the idle fill below adds the rest. Scrolling near the end draws
// BOARD_STEP more per column at a time, small enough that adding them doesn't hold up a frame.
export const BOARD_PAGE = 12;
// A phone shows one column, five or six cards tall: its first draw stops there and the idle fill
// draws the rest (issue #135).
export const BOARD_PAGE_COMPACT = 6;

export function firstPage(compact: boolean): number {
  return compact ? BOARD_PAGE_COMPACT : BOARD_PAGE;
}
export const BOARD_STEP = 10;
// ...drawn a couple per column per frame, so no frame waits on a batch of new cards.
export const BOARD_TRICKLE = 2;
// After the first draw, columns fill up to BOARD_PREFILL cards BOARD_TRICKLE at a time while nothing
// else is happening (no scroll for PREFILL_QUIET_MS), so scrolling rarely has to wait for cards and
// draws none while it moves. Past that, scrolling near the end draws more.
export const BOARD_PREFILL = 40;
export const PREFILL_QUIET_MS = 250;
// The shortest a card is, for how many cards coming back to a scrolled board needs at once.
const SHORTEST_CARD = 90;

// How many cards per column to draw when coming back to a board scrolled to `y`: enough to reach
// that far and a screen more, not everything it had drawn, so going back stays quick; the idle fill
// draws the rest afterwards.
export function restoreLimit(y: number, drawn: number, screen = 1000): number {
  return Math.min(Math.max(drawn, BOARD_PAGE), Math.max(BOARD_PAGE, Math.ceil((y + 2 * screen) / SHORTEST_CARD)));
}

export function groupByCategory(issues: IssueCard[], showDone: boolean): { category: string; issues: IssueCard[] }[] {
  return COLUMNS.filter((category) => showDone || category !== "done").map((category) => ({
    category,
    issues: issues.filter((issue) => issue.statusCategory === category),
  }));
}

// A burst of live changes (a bulk move of 50 tickets) brings many cards into a column that is already
// drawn, and mounting them all in one commit holds the page for over 50 ms. A drawn column mounts
// the new cards it shows (down to `y` plus a screen) at once and the ones below it BURST_STEP a frame,
// starting the frame after (a frame that mounts new cards on screen mounts none below it).
export const BURST_STEP = 6;

// How many cards per column (most `limit`) to draw now. `drawn`: the cards this column drew last
// time, null on its first draw, which draws them all. `focusedAt`: the index J / K rest on, or -1.
export function settledCount(ids: readonly string[], limit: number, drawn: ReadonlySet<string> | null, y: number, screen: number, focusedAt = -1): number {
  const wanted = Math.min(limit, ids.length);
  if (!drawn) return wanted;
  const shown = Math.max(Math.ceil((Math.max(0, y) + Math.max(screen, SHORTEST_CARD)) / SHORTEST_CARD) + 1, focusedAt + 1);
  let onScreen = 0;
  let below = 0;
  for (let at = 0; at < wanted; at++) {
    if (drawn.has(ids[at]!)) continue;
    if (at < shown) onScreen += 1;
    else if (onScreen > 0 || below >= BURST_STEP) return at;
    else below += 1;
  }
  return wanted;
}
