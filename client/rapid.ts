// Rapid review: which ticket needs the owner next. Pure, so it is tested.
//
// Order: unread inbox items (newest first), then tickets In Review with an open PR waiting for the
// owner's review, then the board's active view in board order. Tickets an agent is running on are
// skipped (nothing to do until it finishes), and so are tickets already handled this session.

export interface RapidItem {
  issueId: string;
  identifier: string;
  running: boolean;
}

export interface RapidSources {
  inbox: (RapidItem & { unread: boolean; at: string })[];
  reviews: RapidItem[];
  board: RapidItem[];
}

export function rapidOrder({ inbox, reviews, board }: RapidSources): RapidItem[] {
  const unread = inbox.filter((row) => row.unread).sort((a, b) => b.at.localeCompare(a.at));
  const seen = new Set<string>();
  const order: RapidItem[] = [];
  for (const item of [...unread, ...reviews, ...board]) {
    if (seen.has(item.issueId)) continue;
    seen.add(item.issueId);
    if (!item.running) order.push({ issueId: item.issueId, identifier: item.identifier, running: false });
  }
  return order;
}

// The first ticket in the order that isn't the current one or already handled.
export function nextTicket(order: RapidItem[], currentId: string | null, handled: ReadonlySet<string>): RapidItem | null {
  return order.find((item) => item.issueId !== currentId && !handled.has(item.issueId)) ?? null;
}

// In Review tickets whose open PR is waiting for the owner's review, in PR list order.
export function reviewTickets<C extends { issueId: string; identifier: string }>(
  prRows: (C & { group: string })[],
  issues: { id: string; statusCategory: string; activity?: { state: string } }[],
): RapidItem[] {
  const byId = new Map(issues.map((issue) => [issue.id, issue]));
  return prRows
    .filter((row) => row.group === "review" && byId.get(row.issueId)?.statusCategory === "in_review")
    .map((row) => ({ issueId: row.issueId, identifier: row.identifier, running: byId.get(row.issueId)?.activity?.state === "running" }));
}

// Where "previous" goes: the visits before the current ticket, newest last. Visiting a ticket
// already in the history moves it to the end rather than repeating it.
export function visit(history: string[], issueId: string, limit = 50): string[] {
  const next = [...history.filter((id) => id !== issueId), issueId];
  return next.slice(-limit);
}

export function previousTicket(history: string[], currentId: string | null): string | null {
  for (let i = history.length - 1; i >= 0; i--) if (history[i] !== currentId) return history[i];
  return null;
}

// What the banner says while it counts down to the jump, or when there is nowhere to go.
export function bannerText(done: string, next: { identifier: string } | null): string {
  return next ? `${done} Next: ${next.identifier}` : `${done} You're all caught up.`;
}
