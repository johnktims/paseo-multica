// What the opener of a ticket already knows about it (its key and title), kept for the moment between
// opening the ticket and its data arriving, so the header can draw at once. Optional everywhere.
export interface TicketHint {
  identifier?: string;
  title?: string;
}

const hints = new Map<string, TicketHint>();
const MAX_HINTS = 200;
const keyOf = (issueId: string) => issueId;

export function rememberTicketHint(issueId: string, hint: TicketHint): void {
  if (!hint.identifier && !hint.title) return;
  const merged = { ...hints.get(keyOf(issueId)), ...hint };
  hints.delete(keyOf(issueId));
  hints.set(keyOf(issueId), merged);
  if (hints.size > MAX_HINTS) hints.delete(hints.keys().next().value as string);
}

export function ticketHint(issueId: string): TicketHint | undefined {
  return hints.get(keyOf(issueId));
}
