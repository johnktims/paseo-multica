// Where the ticket page scrolls, and what floats over it: the newest activity, where the page opens,
// when the context bar and the Jump to latest button show. Pure, so it is tested.
import type { TimelineItem } from "./ticket-timeline.ts";

// The newest activity in the timeline: a run in flight (the live row) wins, else the comment
// thread with the newest comment (a reply in an older thread counts), else the last item. `key`
// changes whenever something newer arrives, even inside the same item.
export function latestItem(items: readonly TimelineItem[]): { id: string; key: string } | null {
  let live: { id: string; runId: string } | null = null;
  let thread: { id: string; at: string; commentId: string } | null = null;
  for (const item of items) {
    if (item.kind === "live") live = { id: item.id, runId: item.run.id };
    else if (item.kind === "thread") {
      // A run a comment here started shows inside this thread's card.
      const run = item.live.at(-1);
      if (run) live = { id: item.id, runId: run.id };
      for (const comment of [item.thread.root, ...item.thread.replies]) {
        if (!thread || comment.createdAt.localeCompare(thread.at) >= 0) thread = { id: item.id, at: comment.createdAt, commentId: comment.id };
      }
    }
  }
  if (live) return { id: live.id, key: `live:${live.runId}` };
  if (thread) return { id: thread.id, key: `comment:${thread.commentId}` };
  const last = items.at(-1);
  if (!last) return null;
  return { id: last.id, key: last.kind === "lines" ? `lines:${last.lines.at(-1)?.id ?? last.id}` : last.id };
}

export type InitialScroll = "highlight" | "latest" | "top";

// Where a ticket opens: a comment the inbox or a push points at wins; else the newest activity
// when the setting is on; else the top.
export function initialScroll(options: { highlightCommentId?: string | null; openAtLatest: boolean; hasLatest: boolean }): InitialScroll {
  if (options.highlightCommentId) return "highlight";
  return options.openAtLatest && options.hasLatest ? "latest" : "top";
}

export interface ScrollGeometry {
  // Scroll offset, the visible height and the content's height.
  y: number;
  viewport: number;
  content: number;
  // Where the large title ends, and where the newest activity starts, in content coordinates
  // (null until laid out).
  titleBottom: number | null;
  latestTop: number | null;
}

// Some of the newest activity's first line must be in view to count as seen.
const SEEN_MARGIN = 32;

// The context bar shows once the large title has scrolled out of view.
export function contextBarShown(geometry: ScrollGeometry): boolean {
  return geometry.titleBottom !== null && geometry.titleBottom > 0 && geometry.y > geometry.titleBottom;
}

// Some part of a span of the page (a live run row: its top and bottom in content coordinates) is in
// the visible part of the page. Without a measured viewport nothing counts as visible.
export function spanVisible(span: { top: number; bottom: number }, geometry: Pick<ScrollGeometry, "y" | "viewport">): boolean {
  if (geometry.viewport <= 0) return false;
  return span.bottom > geometry.y && span.top < geometry.y + geometry.viewport;
}

// The newest activity starts below the visible part of the page.
export function latestOffscreen(geometry: ScrollGeometry): boolean {
  if (geometry.latestTop === null || geometry.viewport <= 0) return false;
  return geometry.latestTop > geometry.y + geometry.viewport - SEEN_MARGIN;
}

// The offset that shows the newest activity at the top (or as far down as the page goes).
export function latestOffset(geometry: ScrollGeometry, margin = 8): number {
  const top = Math.max(0, (geometry.latestTop ?? 0) - margin);
  return Math.max(0, Math.min(top, geometry.content - geometry.viewport));
}

// The dot on Jump to latest: something newer arrived while the newest activity was out of view.
// It clears once the newest activity is in view.
export function unseenAfter(previous: { key: string | null; unseen: boolean }, next: { key: string | null; offscreen: boolean }): boolean {
  if (!next.offscreen) return false;
  if (previous.key !== null && next.key !== null && next.key !== previous.key) return true;
  return previous.unseen;
}

// After you send a comment the page scrolls once so its bottom sits just above the composer. The
// scroll view ends where the composer (and, on a phone, the keyboard under it) begins, so its visible
// height already leaves them out. `top` and `bottom` are the comment's edges in content coordinates.
// Null when the comment is already in full view: then the page stays put. A comment taller than the
// view shows its start instead.
export function followOffset(target: { top: number; bottom: number }, view: { y: number; viewport: number }, margin = 12): number | null {
  if (view.viewport <= 0) return null;
  if (target.top >= view.y && target.bottom + margin <= view.y + view.viewport) return null;
  if (target.bottom - target.top + 2 * margin > view.viewport) return Math.max(0, target.top - margin);
  return Math.max(0, target.bottom + margin - view.viewport);
}
