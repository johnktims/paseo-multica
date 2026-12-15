import { createContext } from "react";
import { priorityTicketSettings, type RecentTicket } from "../shared/contracts";
import { activeTicketInput } from "./active-tickets";
import { sameActiveTicket } from "./active-tickets-model";
import { createDeviceStore } from "./device-store";
import { sourceKey, type Source } from "./source-key";

export const PriorityReply = createContext<{ source: string; issueId: string; at: string; onSent(): void } | null>(null);

export const PRIORITY_SCOPE = "priority";
const store = createDeviceStore(priorityTicketSettings, "paseo-plugin-multica.priority-tickets.v1");
export const usePriorityTickets = store.use;

export function addPriority(source: Source, ticket: Omit<RecentTicket, "source" | "at">) {
  const entry = { ...ticket, source: sourceKey(source), at: new Date().toISOString() };
  store.update((current) => current.tickets.some((item) => sameActiveTicket(item, entry))
    ? current : { tickets: [...current.tickets, entry] });
}

export function removePriority(ticket: Pick<RecentTicket, "source" | "issueId" | "at">) {
  store.update((current) => ({
    tickets: current.tickets.filter((item) => !sameActiveTicket(item, ticket) || item.at !== ticket.at),
  }));
}

export function priorityInput(ticket: RecentTicket) {
  const input = activeTicketInput(ticket);
  return { ...input, params: { ...input.params, scope: PRIORITY_SCOPE, list: "Priority" } };
}
