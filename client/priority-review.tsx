import { useHosts, type PluginOpenScreenInput, type PluginScreenProps } from "@getpaseo/plugin/client";
import { Text } from "react-native";
import { paletteOf } from "./palette";
import { font, space } from "./tokens";
import { useEffect, useRef, useState } from "react";
import type { RecentTicket } from "../shared/contracts";
import { sameActiveTicket } from "./active-tickets-model";
import { ListEmpty } from "./list-state";
import { PriorityReply, priorityInput, removePriority, usePriorityTickets } from "./priority-tickets";
import { recordSource, sourceKey, sourceParams } from "./source";
import { ScreenRoot } from "./screen-root";
import { WithWorkspaceRail } from "./workspace-rail";
import { TicketPage } from "./ticket-page";
import { useOpenOn } from "./open-on";
import type { PaseoNavInput } from "./paseo-nav";

export function PriorityReview({ theme, layout, host, navigation, params, openScreen, paseo }: PluginScreenProps & { openScreen(input: PluginOpenScreenInput): void; paseo?: PaseoNavInput }) {
  const hosts = useHosts();
  const colors = paletteOf(theme);
  const initialSource = recordSource(params, host.id);
  const initialKey = { source: sourceKey(initialSource), issueId: params.issueId! };
  const { values: { tickets }, ready } = usePriorityTickets();
  const latest = useRef(tickets);
  latest.current = tickets;
  const [step, setStep] = useState<RecentTicket | null>();
  const current = step === undefined ? tickets.find((ticket) => sameActiveTicket(ticket, initialKey)) : step;
  const currentRef = useRef(current);
  currentRef.current = current;
  const mounted = useRef(false);
  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);

  const issue = current ? priorityInput(current) : null;
  const record = issue ? recordSource(issue.params, host.id) : initialSource;
  const reviewParams = issue?.params ?? params;
  const recordHost = hosts.find(({ serverId }) => serverId === record.hostId)?.label ?? record.hostId;
  const openTicketScreen = useOpenOn(openScreen, host.id);

  function finish(ticket: RecentTicket, acknowledged = false) {
    if (!acknowledged) removePriority(ticket);
    const displayed = currentRef.current;
    if (!mounted.current || !displayed || !sameActiveTicket(displayed, ticket) || displayed.at !== ticket.at) return;
    // Clear the displayed entry immediately so a second acknowledgement cannot advance it again.
    currentRef.current = null;
    const queue = latest.current;
    const at = queue.findIndex((item) => sameActiveTicket(item, ticket));
    setStep(queue[at + 1] ?? queue.find((item) => !sameActiveTicket(item, ticket)) ?? null);
  }

  return (
    <ScreenRoot screenHost={host.id} source={record} keys={{ theme, compact: layout.compact }}
      paseo={paseo ?? { kind: "screen", hostId: host.id, navigation }}
      chat={{ theme, compact: layout.compact, params: reviewParams, openScreen }}>
      <WithWorkspaceRail theme={theme} compact={layout.compact} openScreen={openScreen}>
      {ready && !current && <ListEmpty theme={theme} title={tickets.length ? "Priority ticket cleared" : "Priority is empty"} hint="Open the sidebar to pick what to focus on next." />}
      {current && (
        <PriorityReply.Provider value={{ source: current.source, issueId: current.issueId, at: current.at, onSent: () => finish(current, true) }}>
          {(record.hostId !== host.id || record.connection) && (
            <Text numberOfLines={1} style={{ ...font.caption, color: colors.textMuted, paddingHorizontal: space[3] }}>
              {[recordHost, record.connection].filter(Boolean).join(" · ")}
            </Text>
          )}
          <TicketPage
            key={JSON.stringify([current.source, current.issueId])}
            theme={theme}
            compact={layout.compact}
            issueId={current.issueId}
            forceLatest
            menu={[{ label: "Done for today", onPress: () => finish(current) }]}
            onOpenPr={(repo, number) => openTicketScreen(record.hostId, { screenId: "pr", params: { ...sourceParams(record), repo, number: String(number), issueId: current.issueId, from: "ticket" } })}
            onOpenIssue={(id, identifier) => openTicketScreen(record.hostId, { screenId: "issue", params: { ...sourceParams(record), issueId: id, ...(identifier ? { identifier } : {}) } })}
          />
        </PriorityReply.Provider>
      )}
      </WithWorkspaceRail>
    </ScreenRoot>
  );
}
