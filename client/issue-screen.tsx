import type { PluginOpenScreenInput, PluginScreenProps } from "@getpaseo/plugin/client";
import { PRIORITY_SCOPE } from "./priority-tickets";
import { PriorityReview } from "./priority-review";
import { useDrawerSelection } from "./drawer-ticket";
import { useState } from "react";
import type { TicketRef } from "./inbox-data";
import { InboxTicket } from "./inbox-ticket";
import { useScreenCreate } from "./screen-create";
import { InboxScreenView, type InboxViewProps } from "./inbox-view";
import { ScreenRoot } from "./screen-root";
import { recordSource, sourceKey, sourceParams } from "./source";
import { ticketDraftPrefix } from "./drafts";
import { MovedScreen } from "./moved";
import { useOpener } from "./open-on";
import { movedByPicker } from "./routing";
import { useShownHosts } from "./hosts";
import { INBOX_LIST_SCOPE, INBOX_TICKET_SCOPE, TicketQueue } from "./ticket-queue";
import { titleKey } from "./screen-title";
import { WithWorkspaceRail } from "./workspace-rail";

// "inbox" is what older builds stored as the last ticket for the unread queue.
const LIST_SCOPES = new Set([INBOX_LIST_SCOPE, "inbox"]);

export function isInboxScope(scope: string | undefined): boolean {
  return scope === INBOX_TICKET_SCOPE || LIST_SCOPES.has(scope ?? "");
}

// `host` and `connection` name where the ticket lives; without them (older links, pushes from the
// host itself) it is the screen's host and the connection the push names, else the default one.
export function IssueScreen(props: PluginScreenProps & { openScreen(input: PluginOpenScreenInput): void }) {
  const { theme, layout, params: initial, host, openScreen } = props;
  const moved = movedByPicker(initial, host.id);
  const params = useDrawerSelection(initial, layout.compact && !moved);
  const paseo = { kind: "screen" as const, hostId: host.id, navigation: props.navigation };
  const chat = { theme, compact: layout.compact, params, openScreen };
  const source = recordSource(params, host.id);
  // A ticket moved by Paseo's host picker (routing.ts). Lists aren't: they show the hosts the
  // navigation has on, whichever host renders them.
  if (params.issueId && moved) {
    return <MovedScreen {...props} screenId="issue" label={params.identifier ?? null} draftKey={ticketDraftPrefix(sourceKey(source), params.issueId)} />;
  }
  if (params.scope === PRIORITY_SCOPE && params.issueId) {
    return <PriorityReview key={JSON.stringify([sourceKey(source), params.issueId])} {...props} openScreen={openScreen} params={params} />;
  }
  if (LIST_SCOPES.has(params.scope ?? "")) {
    // A connection's burst push opens that connection's inbox; older pushes the usual merged one.
    return (
      <ScreenRoot screenHost={host.id} pin={params.connection ? source : undefined} keys={{ theme, compact: layout.compact }} paseo={paseo} chat={chat}>
        <StandaloneInbox theme={theme} compact={layout.compact} openScreen={openScreen} />
      </ScreenRoot>
    );
  }
  const body =
    params.scope === INBOX_TICKET_SCOPE && params.issueId ? (
      <InboxTicketScreen key={`${params.issueId}:${params.host ?? ""}:${params.connection ?? ""}`} theme={theme} compact={layout.compact} first={{ ...source, issueId: params.issueId }} hostKey={titleKey(params)} openScreen={openScreen} />
    ) : (
      <TicketQueue key={JSON.stringify([sourceKey(source), params.issueId, params.latest])} theme={theme} compact={layout.compact} scope={params.scope} issueId={params.issueId} hostKey={titleKey(params)} openScreen={openScreen} backToBoard={!layout.compact} forceLatest={Boolean(params.latest)} {...(params.comment ? { highlightCommentId: params.comment } : {})} />
    );
  return (
    <ScreenRoot screenHost={host.id} source={source} keys={{ theme, compact: layout.compact }} paseo={paseo} chat={chat}>
      <WithWorkspaceRail theme={theme} compact={layout.compact} openScreen={openScreen}>{body}</WithWorkspaceRail>
    </ScreenRoot>
  );
}

// A ticket pushed from the compact inbox list. Archiving or snoozing it shows the next row's ticket
// here when it is on this screen's host; with none left, the list takes this screen's place. It is
// rendered here, not opened as another screen, so that going back leaves the inbox instead of
// walking through a history of lists. A next ticket on another host opens that host's screen, so
// Paseo's header names its host.
function InboxTicketScreen({ theme, compact, first, hostKey, openScreen }: { theme: PluginScreenProps["theme"]; compact: boolean; first: TicketRef; hostKey?: string; openScreen(input: PluginOpenScreenInput): void }) {
  const [current, setCurrent] = useState<TicketRef | null>(first);
  const hosts = useShownHosts();
  const opener = useOpener(openScreen);
  // Not a new screen per ticket, even on a phone: Paseo's openScreen always pushes (it has no replace),
  // so Back would walk through every archived ticket. Paseo's title bar says "Inbox" (a screen's
  // title comes only from the params it was opened with) and the page's own row names the ticket
  // shown (client/screen-title.ts).
  const select = (next: TicketRef | null) => {
    if (next && next.hostId !== hosts.screenHost) {
      opener.open(next.hostId, { screenId: "issue", params: { issueId: next.issueId, scope: INBOX_TICKET_SCOPE, ...sourceParams(next), ...(next.identifier ? { identifier: next.identifier } : {}), ...(next.title ? { title: next.title } : {}) } });
    } else setCurrent(next);
  };
  if (current) return <InboxTicket theme={theme} compact={compact} ticket={current} onSelect={select} openScreen={openScreen} hostKey={hostKey} />;
  return <StandaloneInbox theme={theme} compact={compact} openScreen={openScreen} />;
}

// A push or the end of the ticket queue can show the Inbox outside the navigation screen.
function StandaloneInbox({ theme, compact, openScreen }: Omit<InboxViewProps, "onNewIssue">) {
  const opener = useOpener(openScreen);
  const { newIssue, dialogs } = useScreenCreate(theme, compact, (source, issueId) =>
    opener.open(source.hostId, { screenId: "issue", params: { issueId, scope: "all", ...sourceParams(source) } }),
  );
  return (
    <>
      <InboxScreenView theme={theme} compact={compact} openScreen={openScreen} onNewIssue={newIssue} onOpenNavigation={compact ? () => opener.open(opener.here, { screenId: "board", params: { section: "navigation" } }) : undefined} />
      {dialogs}
    </>
  );
}
