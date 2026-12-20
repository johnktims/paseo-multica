// Rapid review: which ticket needs the owner next. Pure, so it is tested.
//
// Order: unread inbox items (newest first, merged across the selected hosts), then tickets In Review with an open PR waiting for the
// owner's review, then the board's active view in board order. Tickets an agent is running on are
// skipped (nothing to do until it finishes), and so are tickets already handled this session.

export interface RapidItem {
  issueId: string;
  identifier: string;
  running: boolean;
  // The sourceKey of the host (and connection) the ticket lives on. With several hosts selected the
  // order spans them, so two hosts' tickets can share an id; items are told apart by rapidKey.
  source?: string;
}

// An item's identity across hosts: "<source key>:<issue id>", or just the id without a source.
export function rapidKey(item: { issueId: string; source?: string }): string {
  return item.source ? `${item.source}:${item.issueId}` : item.issueId;
}

// The source key and issue id back out of a rapidKey (issue ids never contain ":").
export function splitRapidKey(key: string): { source: string | null; issueId: string } {
  const at = key.lastIndexOf(":");
  return at === -1 ? { source: null, issueId: key } : { source: key.slice(0, at), issueId: key.slice(at + 1) };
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
    const key = rapidKey(item);
    if (seen.has(key)) continue;
    seen.add(key);
    if (!item.running) order.push(item.source ? { issueId: item.issueId, identifier: item.identifier, running: false, source: item.source } : { issueId: item.issueId, identifier: item.identifier, running: false });
  }
  return order;
}

// The first ticket after the current one that isn't handled, wrapping around; from a ticket that
// isn't in the order, the first one. Going by position is what keeps Next moving forward: B → C →
// D, never B → C → B. `currentId` and `handled` are rapidKeys.
export function nextTicket(order: RapidItem[], currentId: string | null, handled: ReadonlySet<string>): RapidItem | null {
  const at = currentId === null ? -1 : order.findIndex((item) => rapidKey(item) === currentId);
  for (let step = 1; step <= order.length; step++) {
    const item = order[(at + step) % order.length]!;
    const key = rapidKey(item);
    if (key !== currentId && !handled.has(key)) return item;
  }
  return null;
}

// The order Next walks, kept stable while the session goes on: tickets keep their places when the
// sources reshuffle (reading an inbox item moves it out of "unread", a refetch reorders the board),
// so walking forward never revisits one. Tickets that left the sources drop out, except the current
// one, which stays as the anchor Next counts from. New ones go right after the current ticket, in
// the sources' order, so fresh work comes up next; except those `later` picks (board and review
// tickets that appear because Next moved to another host's ticket), which go at the end.
export function stableOrder(previous: readonly RapidItem[], fresh: readonly RapidItem[], currentId: string | null, later: (item: RapidItem) => boolean = () => false): RapidItem[] {
  if (previous.length === 0) return [...fresh];
  const now = new Map(fresh.map((item) => [rapidKey(item), item]));
  const known = new Set(previous.map(rapidKey));
  const kept = previous.filter((item) => now.has(rapidKey(item)) || rapidKey(item) === currentId).map((item) => now.get(rapidKey(item)) ?? item);
  const added = fresh.filter((item) => !known.has(rapidKey(item)));
  if (added.length === 0) return kept;
  const soon = added.filter((item) => !later(item));
  const end = added.filter(later);
  const at = currentId === null ? -1 : kept.findIndex((item) => rapidKey(item) === currentId);
  return at === -1 ? [...kept, ...soon, ...end] : [...kept.slice(0, at + 1), ...soon, ...kept.slice(at + 1), ...end];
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

// The one previous / next pair a ticket shows. With Jump to next on it walks the tickets needing
// you; off, the list the ticket was opened from (the inbox or the board), or nothing (search, a
// link). `next.accent` draws › in the accent colour; `caughtUp` means Jump to next has nowhere to go.
// `jump` marks the pair Jump to next chose, which a phone's header keeps over its Active tickets pair.
export interface NavStep {
  label: string;
  go(): void;
}
export interface TicketNav {
  previous: NavStep | null;
  next: (NavStep & { accent: boolean }) | null;
  caughtUp: boolean;
  jump?: boolean;
}
export function pickNavigation(
  jump: { on: boolean; next: { identifier: string } | null; goNext(): void; hasPrevious: boolean; goPrevious(): void },
  list: { previous: (() => void) | null; next: (() => void) | null } | null,
): TicketNav {
  if (jump.on) {
    return {
      previous: jump.hasPrevious ? { label: "Previous ticket needing you", go: jump.goPrevious } : null,
      next: jump.next ? { label: `Next: ${jump.next.identifier}`, go: jump.goNext, accent: true } : null,
      caughtUp: !jump.next,
      jump: true,
    };
  }
  return {
    previous: list?.previous ? { label: "Previous ticket", go: list.previous } : null,
    next: list?.next ? { label: "Next ticket", go: list.next, accent: false } : null,
    caughtUp: false,
  };
}

// The pair a ticket's header draws: a phone's Active tickets pair (`active`, null elsewhere) unless
// Jump to next is on, which keeps the tickets needing you (SWE-1667).
export function headerNavigation(usual: TicketNav | undefined, active: TicketNav | null): TicketNav | undefined {
  return active && !usual?.jump ? active : usual;
}

// What handing a ticket back shows. The ticket is marked handled either way (so "next" skips it).
// With Jump to next on and somewhere to go: the banner. Otherwise a toast saying what was done,
// unless `quiet` (a sent comment, whose own "Sent" line is the confirmation): nothing.
export function handBackOutcome(on: boolean, hasNext: boolean, quiet: boolean): "banner" | "toast" | "none" {
  if (on && hasNext) return "banner";
  return quiet ? "none" : "toast";
}
