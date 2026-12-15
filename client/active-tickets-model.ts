import type { RecentTicket } from "../shared/contracts.ts";

type TicketKey = Pick<RecentTicket, "source" | "issueId">;
export const ACTIVE_LIMIT = 5;

export function sameActiveTicket(a: TicketKey, b: TicketKey): boolean {
  return a.source === b.source && a.issueId === b.issueId;
}

export function promoteActive(tickets: RecentTicket[], ticket: RecentTicket): RecentTicket[] {
  return [ticket, ...tickets.filter((item) => !sameActiveTicket(item, ticket))].slice(0, ACTIVE_LIMIT);
}

export function nextActive(tickets: RecentTicket[], current: TicketKey, last: TicketKey | null, step: -1 | 1): RecentTicket | undefined {
  const here = tickets.findIndex((ticket) => sameActiveTicket(ticket, current));
  if (here >= 0 && tickets.length === 1) return;
  const at = here >= 0 ? here : tickets.findIndex((ticket) => last && sameActiveTicket(ticket, last));
  if (at < 0) return step === 1 ? tickets[0] : tickets.at(-1);
  return tickets[(at + step + tickets.length) % tickets.length];
}
