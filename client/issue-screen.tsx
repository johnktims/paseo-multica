import type { PluginOpenScreenInput, PluginScreenProps } from "@getpaseo/plugin/client";
import { useState } from "react";
import { InboxTicket } from "./inbox-ticket";
import { InboxView } from "./inbox-view";
import { INBOX_LIST_SCOPE, INBOX_TICKET_SCOPE, TicketQueue } from "./ticket-queue";

// "inbox" is what older builds stored as the last ticket for the unread queue.
const LIST_SCOPES = new Set([INBOX_LIST_SCOPE, "inbox"]);

export function isInboxScope(scope: string | undefined): boolean {
  return scope === INBOX_TICKET_SCOPE || LIST_SCOPES.has(scope ?? "");
}

export function IssueScreen({ theme, layout, params, openScreen }: PluginScreenProps & { openScreen(input: PluginOpenScreenInput): void }) {
  if (params.scope === INBOX_TICKET_SCOPE && params.issueId) {
    return <InboxTicketScreen theme={theme} compact={layout.compact} first={params.issueId} openScreen={openScreen} />;
  }
  if (LIST_SCOPES.has(params.scope ?? "")) return <InboxView theme={theme} compact={layout.compact} openScreen={openScreen} />;
  return <TicketQueue theme={theme} compact={layout.compact} scope={params.scope} issueId={params.issueId} hostKey={params.identifier} openScreen={openScreen} backToBoard={!layout.compact} />;
}

// A ticket pushed from the compact inbox list. Archiving or snoozing it shows the next row's ticket
// here; with none left, the list takes this screen's place. It is rendered here, not opened as another
// screen, so that going back leaves the inbox instead of walking through a history of lists.
function InboxTicketScreen({ theme, compact, first, openScreen }: { theme: PluginScreenProps["theme"]; compact: boolean; first: string; openScreen(input: PluginOpenScreenInput): void }) {
  const [current, setCurrent] = useState<string | null>(first);
  if (current) return <InboxTicket theme={theme} compact={compact} issueId={current} onSelect={setCurrent} openScreen={openScreen} />;
  return <InboxView theme={theme} compact={compact} openScreen={openScreen} />;
}
