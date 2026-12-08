import type { PluginOpenScreenInput, PluginScreenProps } from "@getpaseo/plugin/client";
import { useState } from "react";
import type { TicketRef } from "./inbox-data";
import { InboxTicket } from "./inbox-ticket";
import { InboxView } from "./inbox-view";
import { ScreenRoot } from "./screen-root";
import { INBOX_LIST_SCOPE, INBOX_TICKET_SCOPE, TicketQueue } from "./ticket-queue";

// "inbox" is what older builds stored as the last ticket for the unread queue.
const LIST_SCOPES = new Set([INBOX_LIST_SCOPE, "inbox"]);

export function isInboxScope(scope: string | undefined): boolean {
  return scope === INBOX_TICKET_SCOPE || LIST_SCOPES.has(scope ?? "");
}

// `host` names the Paseo host the ticket lives on; without it (older links, pushes from the host
// itself) it is the screen's host.
export function IssueScreen({ theme, layout, params, host, openScreen }: PluginScreenProps & { openScreen(input: PluginOpenScreenInput): void }) {
  const ticketHost = params.host || host.id;
  let body;
  if (params.scope === INBOX_TICKET_SCOPE && params.issueId) {
    body = <InboxTicketScreen theme={theme} compact={layout.compact} first={{ hostId: ticketHost, connection: params.host ? params.connection || null : null, issueId: params.issueId }} openScreen={openScreen} />;
  } else if (LIST_SCOPES.has(params.scope ?? "")) {
    body = <InboxView theme={theme} compact={layout.compact} openScreen={openScreen} />;
  } else {
    body = <TicketQueue theme={theme} compact={layout.compact} scope={params.scope} issueId={params.issueId} hostKey={params.identifier} openScreen={openScreen} backToBoard={!layout.compact} />;
  }
  return (
    <ScreenRoot screenHost={host.id} sourceHost={params.host} sourceConnection={params.connection}>
      {body}
    </ScreenRoot>
  );
}

// A ticket pushed from the compact inbox list. Archiving or snoozing it shows the next row's ticket
// here, on whichever host it is; with none left, the list takes this screen's place. It is rendered
// here, not opened as another screen, so that going back leaves the inbox instead of walking through
// a history of lists.
function InboxTicketScreen({ theme, compact, first, openScreen }: { theme: PluginScreenProps["theme"]; compact: boolean; first: TicketRef; openScreen(input: PluginOpenScreenInput): void }) {
  const [current, setCurrent] = useState<TicketRef | null>(first);
  if (current) return <InboxTicket theme={theme} compact={compact} ticket={current} onSelect={setCurrent} openScreen={openScreen} />;
  return <InboxView theme={theme} compact={compact} openScreen={openScreen} />;
}
