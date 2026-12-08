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

// The first ticket after the current one that isn't handled, wrapping around; from a ticket that
// isn't in the order, the first one. Going by position is what keeps Next moving forward: B → C →
// D, never B → C → B.
export function nextTicket(order: RapidItem[], currentId: string | null, handled: ReadonlySet<string>): RapidItem | null {
  const at = currentId === null ? -1 : order.findIndex((item) => item.issueId === currentId);
  for (let step = 1; step <= order.length; step++) {
    const item = order[(at + step) % order.length]!;
    if (item.issueId !== currentId && !handled.has(item.issueId)) return item;
  }
  return null;
}

// The order Next walks, kept stable while the session goes on: tickets keep their places when the
// sources reshuffle (reading an inbox item moves it out of "unread", a refetch reorders the board),
// so walking forward never revisits one. Tickets that left the sources drop out, except the current
// one, which stays as the anchor Next counts from. New ones go right after the current ticket, in
// the sources' order, so fresh work comes up next.
export function stableOrder(previous: readonly RapidItem[], fresh: readonly RapidItem[], currentId: string | null): RapidItem[] {
  if (previous.length === 0) return [...fresh];
  const now = new Map(fresh.map((item) => [item.issueId, item]));
  const known = new Set(previous.map((item) => item.issueId));
  const kept = previous.filter((item) => now.has(item.issueId) || item.issueId === currentId).map((item) => now.get(item.issueId) ?? item);
  const added = fresh.filter((item) => !known.has(item.issueId));
  if (added.length === 0) return kept;
  const at = currentId === null ? -1 : kept.findIndex((item) => item.issueId === currentId);
  return at === -1 ? [...kept, ...added] : [...kept.slice(0, at + 1), ...added, ...kept.slice(at + 1)];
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

// The countdown banner after an action: shown only for the ticket still on screen, and dropped as
// soon as the user moves to another ticket (so a pending jump never fires from somewhere else).
export interface BannerState<T> {
  for: string | null;
  done: string;
  target: T | null;
}

export type BannerEvent<T> =
  | { type: "handed"; actedOn: string | null; shown: string | null; done: string; target: T | null }
  | { type: "shown"; issueId: string | null }
  | { type: "clear" };

export function bannerReducer<T>(state: BannerState<T> | null, event: BannerEvent<T>): BannerState<T> | null {
  switch (event.type) {
    case "handed":
      return event.actedOn === event.shown ? { for: event.actedOn, done: event.done, target: event.target } : state;
    case "shown":
      return state && state.for !== event.issueId ? null : state;
    case "clear":
      return null;
  }
}
