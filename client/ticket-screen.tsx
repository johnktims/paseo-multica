import type { PluginTheme } from "@getpaseo/plugin";
import type { PluginOpenScreenInput } from "@getpaseo/plugin/client";
import { useState } from "react";
import type { IssueCard } from "../shared/contracts";
import { useAssigneeFilter, useMe } from "./assignee-chips";
import { buildQueue, categoriesIncluding, wrapIndex } from "./queue";
import { TicketPage } from "./ticket-page";
import { updateViewPrefs, useViewPrefs } from "./view-prefs";

interface TicketScreenProps {
  theme: PluginTheme;
  compact: boolean;
  // The board selection the ticket was opened from; previous / next move through its tickets.
  scope: string;
  issueId: string;
  issues: IssueCard[] | undefined;
  onBack?(): void;
  openScreen(input: PluginOpenScreenInput): void;
}

// A ticket opened from the board or search: the ticket page, with previous / next through the same
// selection (the saved status chips and assignee filter, ordered by status then newest activity).
export function TicketScreen({ theme, compact, scope, issueId, issues, onBack, openScreen }: TicketScreenProps) {
  const me = useMe();
  const { categories } = useViewPrefs().prefs;
  const [current, setCurrent] = useState(issueId);
  const [frozen, setFrozen] = useState<IssueCard[] | null>(null);
  const assigned = useAssigneeFilter(issues, me, issueId);
  const initialCategory = issues?.find((issue) => issue.id === issueId)?.statusCategory;
  const queue = frozen ?? (assigned ? buildQueue(assigned, categoriesIncluding(categories, initialCategory)) : []);
  const index = queue.findIndex((issue) => issue.id === current);

  function open(id: string) {
    if (!frozen) setFrozen(queue);
    setCurrent(id);
    updateViewPrefs({ lastTicket: { issueId: id, scope } });
  }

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
      onBack={onBack}
      navigation={index >= 0 && queue.length > 1 ? { onPrevious: () => move(-1), onNext: () => move(1) } : undefined}
      onOpenPr={(repo, number) => openScreen({ screenId: "pr", params: { repo, number: String(number), issueId: current } })}
      onOpenIssue={open}
    />
  );
}
