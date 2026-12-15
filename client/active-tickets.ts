import { activeTicketSettings, type RecentTicket } from "../shared/contracts";
import { nextActive, promoteActive, sameActiveTicket } from "./active-tickets-model";
import { createDeviceStore } from "./device-store";
import { parseSourceKey, sourceKey, sourceParams, type Source } from "./source-key";
import { ISSUES_LIST, LIST_PARAM } from "./screen-title";

const store = createDeviceStore(activeTicketSettings, "paseo-plugin-multica.active-tickets.v1");
export const useActiveTickets = store.use;

type ActiveKey = Pick<RecentTicket, "source" | "issueId">;
const CURSOR = Symbol.for("paseo-plugin-multica.active-ticket-cursor");
const session = globalThis as unknown as Record<symbol, ActiveKey | undefined>;

export function selectActive(ticket: ActiveKey) {
  session[CURSOR] = { source: ticket.source, issueId: ticket.issueId };
}

export function keepActive(source: Source, ticket: Omit<RecentTicket, "source" | "at">) {
  const entry = { ...ticket, source: sourceKey(source), at: new Date().toISOString() };
  selectActive(entry);
  store.update((current) => ({ tickets: promoteActive(current.tickets, entry) }));
}

export function removeActive(ticket: ActiveKey) {
  store.update((current) => ({ tickets: current.tickets.filter((item) => !sameActiveTicket(item, ticket)) }));
}

export function adjacentActive(tickets: RecentTicket[], current: ActiveKey, step: -1 | 1) {
  return nextActive(tickets, current, session[CURSOR] ?? null, step);
}

export function activeTicketInput(ticket: RecentTicket) {
  return { screenId: "issue", params: { ...sourceParams(parseSourceKey(ticket.source)), scope: "all", issueId: ticket.issueId, identifier: ticket.identifier, title: ticket.title, [LIST_PARAM]: ISSUES_LIST } };
}
