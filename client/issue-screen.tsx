import type { PluginOpenScreenInput, PluginScreenProps } from "@getpaseo/plugin/client";
import { useState } from "react";
import type { TicketRef } from "./inbox-data";
import { InboxTicket } from "./inbox-ticket";
import { InboxView } from "./inbox-view";
import { ScreenRoot } from "./screen-root";
import { recordSource } from "./source";
import { INBOX_LIST_SCOPE, INBOX_TICKET_SCOPE, TicketQueue } from "./ticket-queue";

// "inbox" is what older builds stored as the last ticket for the unread queue.
const LIST_SCOPES = new Set([INBOX_LIST_SCOPE, "inbox"]);

export function isInboxScope(scope: string | undefined): boolean {
  return scope === INBOX_TICKET_SCOPE || LIST_SCOPES.has(scope ?? "");
}

// `host` and `connection` name where the ticket lives; without them (older links, pushes from the
// host itself) it is the screen's host and the connection the push names, else the default one.
export function IssueScreen({ theme, layout, params, host, openScreen }: PluginScreenProps & { openScreen(input: PluginOpenScreenInput): void }) {
  const source = recordSource(params, host.id);
  if (LIST_SCOPES.has(params.scope ?? "")) {
    // A connection's burst push opens that connection's inbox; older pushes the usual merged one.
    return (
      <ScreenRoot screenHost={host.id} pin={params.connection ? source : undefined} keys={{ theme, compact: layout.compact }}>
        <InboxView theme={theme} compact={layout.compact} openScreen={openScreen} />
      </ScreenRoot>
    );
  }
  const body =
    params.scope === INBOX_TICKET_SCOPE && params.issueId ? (
      <InboxTicketScreen theme={theme} compact={layout.compact} first={{ ...source, issueId: params.issueId }} hostKey={params.identifier} openScreen={openScreen} />
    ) : (
      <TicketQueue theme={theme} compact={layout.compact} scope={params.scope} issueId={params.issueId} hostKey={params.identifier} openScreen={openScreen} backToBoard={!layout.compact} />
    );
  return (
    <ScreenRoot screenHost={host.id} source={source} keys={{ theme, compact: layout.compact }}>
      {body}
    </ScreenRoot>
  );
}

// A ticket pushed from the compact inbox list. Archiving or snoozing it shows the next row's ticket
// here, on whichever host it is; with none left, the list takes this screen's place. It is rendered
// here, not opened as another screen, so that going back leaves the inbox instead of walking through
// a history of lists.
function InboxTicketScreen({ theme, compact, first, hostKey, openScreen }: { theme: PluginScreenProps["theme"]; compact: boolean; first: TicketRef; hostKey?: string; openScreen(input: PluginOpenScreenInput): void }) {
  const [current, setCurrent] = useState<TicketRef | null>(first);
  if (current) return <InboxTicket theme={theme} compact={compact} ticket={current} onSelect={setCurrent} openScreen={openScreen} hostKey={hostKey} />;
  return <InboxView theme={theme} compact={compact} openScreen={openScreen} />;
}
