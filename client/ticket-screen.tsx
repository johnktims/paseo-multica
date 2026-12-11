import type { PluginTheme } from "@getpaseo/plugin";
import type { PluginOpenScreenInput } from "@getpaseo/plugin/client";
import { useState } from "react";
import type { IssueCard } from "../shared/contracts";
import { useAssigneeFilter, useMe } from "./assignee-chips";
import { buildNavigationQueue, wrapIndex } from "./queue";
import { RapidBanner, RapidBar, ticketNavigation, useRapid, type RapidTarget } from "./rapid-view";
import { TicketPage } from "./ticket-page";
import { sourceKey, sourceParams, useSource } from "./source";
import { useOpener } from "./open-on";
import { useUpdateViewPrefs, useViewPrefs } from "./view-prefs";
import { ISSUES_LIST, LIST_PARAM } from "./screen-title";

interface TicketScreenProps {
  theme: PluginTheme;
  compact: boolean;
  // The board selection the ticket was opened from; previous / next move through its tickets.
  scope: string;
  issueId: string;
  // The ticket key the host shows in its title (phone), so the page need not repeat it.
  hostKey?: string;
  highlightCommentId?: string;
  issues: IssueCard[] | undefined;
  onBack?(): void;
  backLabel?: string;
  openScreen(input: PluginOpenScreenInput): void;
  // A pull request opened in place (wide layouts, issue #152); without it, as a screen of its own.
  onOpenPr?(repo: string, number: number, issueId: string): void;
}

// A ticket opened from the board or search: the ticket page, with previous / next through the same
// selection (the saved status chips and assignee filter, ordered by status then newest activity).
export function TicketScreen({ theme, compact, scope, issueId, hostKey, highlightCommentId, issues, onBack, backLabel, openScreen, onOpenPr }: TicketScreenProps) {
  const source = useSource();
  const opener = useOpener(openScreen);
  const updateViewPrefs = useUpdateViewPrefs();
  const me = useMe();
  const { categories, boardView } = useViewPrefs().prefs;
  const [current, setCurrent] = useState(issueId);
  const [frozen, setFrozen] = useState<IssueCard[] | null>(null);
  const assigned = useAssigneeFilter(issues, me, issueId);
  const queue = frozen ?? (assigned && me ? buildNavigationQueue(assigned, boardView, me, categories, issueId) : []);
  const index = queue.findIndex((issue) => issue.id === current);

  function open(id: string, known?: string) {
    if (!frozen) setFrozen(queue);
    setCurrent(id);
    const identifier = known ?? queue.find((issue) => issue.id === id)?.identifier;
    updateViewPrefs({ lastTicket: { issueId: id, scope, ...(identifier ? { identifier } : {}) } });
  }

  // Next can lead to another host's ticket (an unread inbox item there): that opens its own screen,
  // on its host.
  const jump = (target: RapidTarget) =>
    sourceKey(target.source) === sourceKey(source) ? open(target.issueId, target.identifier) : opener.open(target.source.hostId, { screenId: "issue", params: { issueId: target.issueId, scope: "all", ...sourceParams(target.source), ...(target.identifier ? { identifier: target.identifier } : {}), ...(compact ? { [LIST_PARAM]: ISSUES_LIST } : {}) } });
  const rapid = useRapid({ currentId: current, jump, openBoard: () => (onBack ? onBack() : opener.openBoard()) });

  function move(delta: number) {
    const next = queue[wrapIndex(index + delta, queue.length)];
    if (next) open(next.id);
  }

  return (
    <TicketPage
      key={current}
      theme={theme}
      compact={compact}
      issueId={current}
      hostKey={hostKey}
      {...(highlightCommentId && current === issueId ? { highlightCommentId } : {})}
      onBack={onBack}
      {...(backLabel ? { backLabel } : {})}
      navigation={ticketNavigation(rapid, index >= 0 && queue.length > 1 ? { previous: () => move(-1), next: () => move(1) } : null)}
      menu={compact ? [{ label: "Jump to next", checked: rapid.on, onPress: () => rapid.setOn(!rapid.on) }] : undefined}
      onOpenPr={(repo, number) => (onOpenPr ? onOpenPr(repo, number, current) : opener.open(source.hostId, { screenId: "pr", params: { repo, number: String(number), issueId: current, from: "ticket", ...sourceParams(source) } }))}
      onOpenIssue={open}
      rapid={
        <>
          {compact ? null : <RapidBar theme={theme} rapid={rapid} compact={compact} navigation={false} />}
          <RapidBanner theme={theme} rapid={rapid} compact={compact} />
        </>
      }
      // Marks the ticket handled; no toast (the comment's own "Queued · …", then a brief "Sent", says it went). With Jump to next on and a next ticket, the banner.
      onCommentSent={() => rapid.handedBack("Sent to the agent.", undefined, { quiet: true })}
    />
  );
}
