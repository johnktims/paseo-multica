import type { PluginTheme } from "@getpaseo/plugin";
import type { PluginOpenScreenInput } from "@getpaseo/plugin/client";
import { activeTicketInput } from "./active-tickets";
import { parseSourceKey } from "./source-key";
import { useRef, useState } from "react";
import { SnoozeMenu } from "./snooze-menu";
import { useStoredState } from "./use-stored";
import { clearDrafts } from "./drafts";
import { isNoticeId } from "../shared/contracts";
import { Pressable, Text, View } from "react-native";
import { activeInboxPage, useFilteredInboxRows, useInboxActions, type TicketRef, type Until } from "./inbox-data";
import { dismissUndoToast, showUndoToast, useUndoToast } from "./undo-toast";
import { nextAfter, rowKey } from "./inbox-list";
import { useShownHosts } from "./hosts";
import { RapidBanner, RapidBar, ticketNavigation, useRapid } from "./rapid-view";
import { SourceProvider, sourceOf, sourceParams } from "./source";
import { openInPlace, useOpener } from "./open-on";
import { HeaderButton, TicketPage } from "./ticket-page";
import { KeyHint, useShortcut, useShortcutScope } from "./shortcut-runtime";
import { useFabInset } from "./chat-panel";
import { useInboxSidebar } from "./sidebar-presence";
import { ISSUES_LIST, LIST_PARAM } from "./screen-title";
import { paletteOf } from "./palette";
import { font, heights, radii, space, weight } from "./tokens";
import { SlideIn, useWebHover } from "./motion-views";
import { distance, duration } from "./motion";

interface InboxTicketProps {
  theme: PluginTheme;
  compact: boolean;
  ticket: TicketRef;
  // Called with the ticket to show next (perhaps on another host), or null when the inbox has
  // nothing left to show.
  onSelect(ticket: TicketRef | null): void;
  openScreen(input: PluginOpenScreenInput): void;
  // The ticket key the host shows in its title (a phone); see TicketPage.
  hostKey?: string;
  // Wide, with the inbox showing one pane (issue #157): back to the list.
  onBack?(): void;
}

// An open inbox ticket: the ticket itself with Snooze, Archive and a menu above it. Archiving or
// snoozing moves on to the next row; with rapid review's "Jump to next" on, it goes to the next
// ticket needing you instead (unread inbox first), with Undo and Stay.
export function InboxTicket(props: InboxTicketProps) {
  return (
    <SourceProvider source={sourceOf(props.ticket)}>
      <InboxTicketBody {...props} />
    </SourceProvider>
  );
}

function InboxTicketBody({ theme, compact, ticket, onSelect, openScreen, hostKey, onBack }: InboxTicketProps) {
  const source = sourceOf(ticket);
  const { issueId } = ticket;
  const colors = paletteOf(theme);
  const hosts = useShownHosts();
  const opener = useOpener(openScreen);
  // The next row after archive or snooze, and ‹ ›, walk the rows the filters show (issue #138).
  // A phone's ticket screen walks tickets only: a notification on no ticket opens in the inbox's sheet.
  const { rows: inboxRows } = useFilteredInboxRows(activeInboxPage(), hosts.shown);
  const rows = compact ? inboxRows.filter((candidate) => !isNoticeId(candidate.issueId)) : inboxRows;
  const { act, undo, restore } = useInboxActions();
  const key = rowKey(source.hostId, issueId, source.connection);
  // The snooze times shown, and the time being picked, kept across a layout flip (issue #187).
  const snoozeKey = `inbox-ticket:snooze:${key}`;
  const [panel, setPanelStored] = useStoredState<"snooze" | null>(`${snoozeKey}:panel`, null, { afterFlip: true });
  const setPanel = (next: "snooze" | null) => {
    if (next === null) clearDrafts(`${snoozeKey}:menu`);
    setPanelStored(next);
  };
  const triageInDrawer = useInboxSidebar();
  const row = triageInDrawer ? undefined : rows.find((candidate) => candidate.key === key);
  const rapid = useRapid({
    currentId: issueId,
    jump: (target) => {
      const known = rows.find((candidate) => candidate.issueId === target.issueId);
      onSelect({ ...target.source, issueId: target.issueId, ...(target.identifier ? { identifier: target.identifier } : {}), ...(known ? { title: known.title } : {}) });
    },
    openBoard: opener.openBoard,
  });

  function leave(change: "archive" | "snooze", until: Until | null = null) {
    if (!row) return;
    if (rapid.on) {
      const gone = row;
      act(gone, change, until);
      setPanel(null);
      rapid.handedBack(change === "archive" ? `Archived ${gone.identifier}.` : `Snoozed ${gone.identifier}.`, () => restore(gone, change));
      return;
    }
    const next = nextAfter(rows, key, (candidate) => candidate.key);
    const gone = row;
    act(row, change, until);
    if (next?.unread) act(next, "read");
    setPanel(null);
    // Ten seconds of Undo, above the composer of whatever shows next. Undo brings the ticket back in
    // its place in the list and shows it again, here or on the screen showing the toast (issue #151).
    showUndoToast(change === "archive" ? `Archived ${gone.identifier}.` : `Snoozed ${gone.identifier}.`, () => restore(gone, change), Date.now(), { ...sourceOf(gone), issueId: gone.issueId, identifier: gone.identifier, title: gone.title });
    onSelect(next ? { ...sourceOf(next), issueId: next.issueId, identifier: next.identifier, title: next.title } : null);
  }

  // Keyboard: E archives, H opens the snooze times, U marks read or unread; Z first undoes what Jump
  // to next is waiting on. On a phone this screen also takes J / K (the next and previous rows) and
  // Z; on wide layouts the list beside it does.
  const scope = useShortcutScope("inbox");
  const moveTo = (by: number) => {
    const at = rows.findIndex((candidate) => candidate.key === key);
    const next = at < 0 ? rows[0] : rows[at + by];
    if (!next) return false;
    if (next.unread) act(next, "read");
    onSelect({ ...sourceOf(next), issueId: next.issueId, identifier: next.identifier, title: next.title });
  };
  // ‹ ›: the tickets needing you with Jump to next on, else the inbox's own order.
  const at = rows.findIndex((candidate) => candidate.key === key);
  const navigation = ticketNavigation(rapid, at < 0 && rows.length === 0 ? null : { previous: at > 0 ? () => moveTo(-1) : null, next: at < 0 || at < rows.length - 1 ? () => moveTo(1) : null });
  useShortcut("inbox.archive", () => (row ? leave("archive") : false), { scope });
  useShortcut("inbox.snooze", () => (row ? setPanel(panel === "snooze" ? null : "snooze") : false), { scope });
  useShortcut("inbox.unread", () => (row ? void act(row, row.unread ? "read" : "unread", null, true) : false), { scope });
  useShortcut(
    "inbox.undo",
    () => {
      if (rapid.banner?.undo) return rapid.undo();
      if (!compact || triageInDrawer) return false;
      const back = undo();
      if (!back) return false;
      dismissUndoToast();
      onSelect({ ...sourceOf(back), issueId: back.issueId, identifier: back.identifier });
    },
    { scope },
  );

  // The Snooze button, to give focus back when the menu closes from the keyboard.
  const snoozeButton = useRef<View>(null);
  const closeSnooze = () => {
    setPanel(null);
    setTimeout(() => (snoozeButton.current as unknown as { focus?(): void } | null)?.focus?.(), 0);
  };
  const button = (label: string, onPress: () => void, accessibilityLabel: string, active = false, shortcut?: string) => (
    <Pressable
      key={label}
      ref={label === "Snooze" ? snoozeButton : undefined}
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel}
      accessibilityState={{ expanded: active }}
      onPress={onPress}
      hitSlop={8}
      // Multica's outline button: 28 high, 10 in, 13/18 medium.
      style={{ height: heights.button, justifyContent: "center", paddingHorizontal: space[2.5], borderRadius: radii.md, borderWidth: 1, borderColor: colors.border, backgroundColor: active ? colors.selected : colors.surface }}
    >
      <View style={{ flexDirection: "row", alignItems: "center", gap: space[1.5] }}>
        <Text style={{ color: colors.text, ...font.label, fontWeight: weight.medium }}>{label}</Text>
        {shortcut ? <KeyHint action={shortcut} /> : null}
      </View>
    </Pressable>
  );

  // Archive / Snooze sit in the ticket's own header bar (icons on a phone); the snooze times open
  // under it. "…" (the page's menu) holds Mark unread and, on a phone, Jump to next.
  const actions = row ? (
    compact ? (
      <>
        <HeaderButton theme={theme} compact icon="Archive" label="Archive this ticket" onPress={() => leave("archive")} />
        <HeaderButton theme={theme} compact icon="Clock" label="Snooze this ticket" active={panel === "snooze"} onPress={() => setPanel(panel === "snooze" ? null : "snooze")} />
      </>
    ) : (
      <>
        {button("Snooze", () => setPanel(panel === "snooze" ? null : "snooze"), "Snooze this ticket", panel === "snooze", "inbox.snooze")}
        {button("Archive", () => leave("archive"), "Archive this ticket", false, "inbox.archive")}
      </>
    )
  ) : null;
  // A narrow pane (the chat panel beside it, issue #157): the same two as icons, then in the "…" menu.
  const actionIcons = row && !compact ? (
    <>
      <HeaderButton theme={theme} icon="Clock" label="Snooze this ticket" active={panel === "snooze"} onPress={() => setPanel(panel === "snooze" ? null : "snooze")} />
      <HeaderButton theme={theme} icon="Archive" label="Archive this ticket" onPress={() => leave("archive")} />
    </>
  ) : undefined;
  const actionItems = row && !compact
    ? [
        { label: "Snooze", accessibilityLabel: "Snooze this ticket", onPress: () => setPanel(panel === "snooze" ? null : "snooze") },
        { label: "Archive", accessibilityLabel: "Archive this ticket", onPress: () => leave("archive") },
      ]
    : undefined;
  const menu = [
    ...(row ? [{ label: "Mark unread", accessibilityLabel: "Mark this ticket unread", onPress: () => act(row, "unread") }] : []),
    ...(compact ? [{ label: "Jump to next", checked: rapid.on, onPress: () => rapid.setOn(!rapid.on) }] : []),
  ];
  // The snooze times (issue #151): each with when it ends, then Pick a time; keyboard on wide layouts.
  const actionsPanel = row && panel ? <SnoozeMenu theme={theme} compact={compact} onPick={(until) => leave("snooze", until)} onClose={closeSnooze} storeKey={`${snoozeKey}:menu`} /> : null;

  return (
    <View style={{ flex: 1, backgroundColor: colors.page }}>
      <TicketPage
        key={key}
        theme={theme}
        compact={compact}
        issueId={issueId}
        hostKey={hostKey}
        forceLatest
        onOpenPr={(repo, number) => opener.open(source.hostId, { screenId: "pr", params: { repo, number: String(number), issueId, from: "inbox", ...sourceParams(source) } })}
        onOpenIssue={(id, identifier) => opener.open(source.hostId, { screenId: "issue", params: { issueId: id, scope: "all", ...sourceParams(source), ...(identifier ? { identifier } : {}), ...(compact ? { [LIST_PARAM]: ISSUES_LIST } : {}) } })}
        onOpenActive={compact ? (entry) => {
          const target = parseSourceKey(entry.source);
          if (target.hostId === source.hostId) onSelect({ ...target, issueId: entry.issueId, identifier: entry.identifier, title: entry.title });
          else openInPlace(() => opener.open(target.hostId, activeTicketInput(entry)));
        } : undefined}
        navigation={navigation}
        menu={menu}
        footer={triageInDrawer ? undefined : <UndoToastRow theme={theme} compact={compact} onReopen={onSelect} />}
        rapid={
          <>
            {compact ? null : <RapidBar theme={theme} rapid={rapid} compact={compact} navigation={false} />}
            <RapidBanner theme={theme} rapid={rapid} compact={compact} />
          </>
        }
        // Marks the ticket handled; no toast (the comment's own "Queued · …", then a brief "Sent", says it went). With Jump to next on and a next ticket, the banner.
        onCommentSent={() => rapid.handedBack("Sent to the agent.", undefined, { quiet: true })}
        actions={actions}
        actionIcons={actionIcons}
        actionItems={actionItems}
        actionsPanel={actionsPanel}
        {...(onBack ? { onBack, backLabel: "Back to the inbox" } : {})}
      />
    </View>
  );
}

// "Archived LUM-6." with Undo, above the composer, for ten seconds after leaving a ticket.
// It slides up into place and back down as it goes, as Multica's toasts do (400 ms).
// Undo shows the ticket it brought back in place of this one (`onReopen`).
export function UndoToastRow({ theme, compact, onReopen, sidebar = false }: { theme: PluginTheme; compact: boolean; sidebar?: boolean; onReopen?(ticket: TicketRef): void }) {
  const fabInset = useFabInset();
  const current = useUndoToast();
  const last = useRef(current);
  if (current) last.current = current;
  const toast = current ?? last.current;
  const hover = useWebHover();
  const colors = paletteOf(theme);
  return (
    <>
    {sidebar && <View accessibilityLiveRegion="polite" aria-live="polite" aria-atomic
      style={{ position: "absolute", width: 1, height: 1, overflow: "hidden" }}>
      {current && <Text style={{ ...font.label }}>{current.text}</Text>}
    </View>}
    {toast && <SlideIn testID="undo-row" show={Boolean(current)} appear from="bottom" by={distance.toast} enterMs={duration.toast} exitMs={duration.fast}>
    <View
      accessibilityLabel={toast.text}
      accessibilityLiveRegion={sidebar ? undefined : "polite"}
      style={{ flexDirection: "row", alignItems: "center", gap: space[2], marginHorizontal: compact ? space[2] : space[6], marginRight: compact && !onReopen ? Math.max(space[2], fabInset) : undefined, marginBottom: space[1.5], paddingLeft: space[3], paddingRight: space[1], paddingVertical: space[1], borderRadius: radii.lg, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.control }}
    >
      <Text numberOfLines={1} style={{ flex: 1, color: colors.text, ...font.label }}>
        {toast.text}
      </Text>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel="Undo"
        hitSlop={6}
        onPress={() => {
          toast.undo();
          dismissUndoToast();
          if (toast.reopen) onReopen?.(toast.reopen);
        }}
        style={({ pressed }) => ({ paddingHorizontal: space[3], paddingVertical: space[2], borderRadius: radii.md, backgroundColor: pressed ? colors.surface : "transparent", ...hover })}
      >
        <Text style={{ color: colors.link, ...font.label, fontWeight: weight.semibold }}>Undo</Text>
      </Pressable>
    </View>
    </SlideIn>}
    </>
  );
}
