import type { PluginTheme } from "@getpaseo/plugin";
import type { PluginOpenScreenInput, PluginScreenParams } from "@getpaseo/plugin/client";
import { activeTicketInput, keepActive, selectActive } from "./active-tickets";
import { ActiveTicketsView } from "./active-tickets-view";
import { SearchView, type SearchOpen } from "./search-view";
import { endSession, sidebarSearchSession } from "./search-session";
import { applyNavTarget } from "./nav";
import { selectionKey } from "./picker";
import { ISSUES_LIST, LIST_PARAM } from "./screen-title";
import { useEffect, useMemo, useRef, useState } from "react";
import { Keyboard, Pressable, Text, View } from "react-native";
import { CHAT_INBOX_PREFIX, isNoticeId, type RecentTicket } from "../shared/contracts";
import { PriorityDrawer, RunningDrawer } from "./priority-drawer";
import { priorityInput, usePriorityTickets } from "./priority-tickets";
import type { PriorityDrop } from "./priority-drag";
import { ListEmpty } from "./list-state";
import { useInboxSidebar } from "./sidebar-presence";
import { NoticePane, NoticeSheet } from "./inbox-notice";
import { nextAfter } from "./inbox-list";
import { useOpenChat } from "./chat-panel";
import { currentPage, rememberPage, useSplitInbox, inboxListId, resetKept, useFilteredInboxRows, useInboxActions, type InboxPage, type TicketRef } from "./inbox-data";
import { useShownHosts } from "./hosts";
import { useShortcut, useShortcutScope } from "./shortcut-runtime";
import { rowKey } from "./inbox-list";
import { InboxList } from "./inbox-list-view";
import { InboxTicket, UndoToastRow } from "./inbox-ticket";
import { inboxPanes } from "./pane-layout";
import { parseSourceKey, sourceOf, sourceParams } from "./source";
import { useOpener } from "./open-on";
import { INBOX_TICKET_SCOPE } from "./ticket-queue";
import { font, radii, space, weight } from "./tokens";
import { paletteOf } from "./palette";
import { ScreenBar } from "./screen-bar";
import { dismissUndoToast } from "./undo-toast";
import { resetOrder } from "./inbox-order";

export interface InboxViewProps {
  theme: PluginTheme;
  compact: boolean;
  onNewIssue(): void;
  onOpenNavigation?(): void;
  openScreen(input: PluginOpenScreenInput): void;
  beforeOpen?(): void;
  presentTicket?(params: PluginScreenParams): void;
  // The sidebar on a wide screen: a hardware keyboard drives its Search.
  keyboard?: boolean;
  // Wide: the ticket the pane shows (a notification's or a chat's row: none), for a narrowing window
  // to open as the phone's screen (screen.tsx, screen-top.ts).
  onPaneTicket?(ticket: TicketRef | null): void;
}

let sidebarActive = false;

export function InboxSidebarHint({ theme }: { theme: PluginTheme }) {
  return <ListEmpty theme={theme} title="Inbox is in the Paseo sidebar" hint="Open the sidebar to see Priority, Inbox and Search." />;
}

export function InboxScreenView(props: InboxViewProps) {
  const sidebar = useInboxSidebar();
  if (sidebar) {
    return <InboxSidebarHint theme={props.theme} />;
  }
  return <InboxView {...props} />;
}

// Wide layouts show a list and a ticket side by side. On a phone the sidebar presents a ticket
// over the drawer, while the standalone Inbox opens the ticket as another screen.
export function InboxView({ theme, compact, openScreen, onNewIssue, onOpenNavigation, beforeOpen, presentTicket, keyboard = false, onPaneTicket }: InboxViewProps) {
  const colors = paletteOf(theme);
  const split = useSplitInbox();
  const [active, setActiveState] = useState(() => Boolean(beforeOpen) && sidebarActive);
  const setActive = (next: boolean) => {
    if (beforeOpen) sidebarActive = next;
    setActiveState(next);
  };
  // The sidebar's Search is a session (search-session.ts, SWE-2523): opening a result leaves it showing,
  // so Back from the ticket (or the drawer opened again) finds the same results; Close ends it.
  const session = beforeOpen ? sidebarSearchSession() : undefined;
  const [search, setSearchState] = useState(() => Boolean(session?.open));
  const setSearch = (next: boolean) => {
    if (session) session.open = next;
    setSearchState(next);
  };
  const searchButton = useRef<View>(null);
  const closeSearch = () => {
    Keyboard.dismiss();
    if (session) endSession(session);
    setSearch(false);
    // Focus goes back to the Search button that opened it.
    requestAnimationFrame(() => (searchButton.current as unknown as { focus?(): void } | null)?.focus?.());
  };
  const priorityZone = useRef<View>(null);
  const [dragging, setDragging] = useState(false);
  const drop: PriorityDrop = {
    start: () => setDragging(true),
    cancel: () => setDragging(false),
    end(x, y, add) {
      setDragging(false);
      priorityZone.current?.measureInWindow((left, top, width, height) => {
        if (width > 0 && height > 0 && x >= left && x <= left + width && y >= top && y <= top + height) add();
      });
    },
  };
  const [page, setTabState] = useState<InboxPage>(currentPage);
  const tab = !split && page === "updates" ? "inbox" : page;
  const [selected, setSelected] = useState<TicketRef | null>(null);
  // A phone: the notification on no ticket shown in a sheet (issue #157).
  const [noticeKey, setNoticeKey] = useState<string | null>(null);
  // Its own width (less the chat panel beside it): two panes, or one (pane-layout.ts, issue #157).
  const [width, setWidth] = useState(0);
  const setTab = (next: InboxPage) => {
    rememberPage(next);
    if (split && next !== tab) setSelected(null);
    setTabState(next);
  };
  // Keyboard (wide): J / K move the selection and the ticket pane follows; Z undoes the last archive,
  // snooze or read toggle and shows that ticket again. The open ticket takes E, H and U.
  const hosts = useShownHosts();
  const opener = useOpener(openScreen);
  const open = (hostId: string, input: PluginOpenScreenInput) => {
    if (beforeOpen && search) Keyboard.dismiss();
    if (presentTicket && input.screenId === "issue" && input.params?.issueId) {
      presentTicket({ ...input.params, host: input.params.host ?? hostId });
      return;
    }
    opener.open(hostId, input);
    beforeOpen?.();
  };
  const openActive = (ticket: RecentTicket) => {
    selectActive(ticket);
    open(parseSourceKey(ticket.source).hostId, activeTicketInput(ticket));
  };
  const searchOpen: SearchOpen = {
    ticket(source, ticket) {
      keepActive(source, { ...ticket, title: ticket.title ?? ticket.identifier });
      open(source.hostId, { screenId: "issue", params: { ...sourceParams(source), ...ticket, scope: "all", [LIST_PARAM]: ISSUES_LIST } });
    },
    pr(source, row) {
      open(source.hostId, { screenId: "pr", params: { ...sourceParams(source), repo: row.repo, number: String(row.number), from: "search", ...(row.issueId ? { issueId: row.issueId } : {}) } });
    },
    project(source, id) {
      applyNavTarget({ section: "board", view: "all", hostId: source.hostId, selection: selectionKey({ kind: "project", id }) }, hosts);
      open(source.hostId, { screenId: "board", params: { section: "board" } });
    },
    agent(source, agent) {
      const run = agent.activeRuns.find((item) => item.issueId) ?? agent.lastRun;
      if (run?.issueId) open(source.hostId, { screenId: "issue", params: { ...sourceParams(source), issueId: run.issueId, scope: "all" } });
      else open(source.hostId, { screenId: "board", params: { section: "agents" } });
    },
  };
  // J / K walk the rows the filters show (issue #138).
  const listId = inboxListId(tab === "updates" ? "inbox" : tab, hosts.shown);
  const orderedFor = useRef<string | null>(null);
  const key = `${listId}:${tab}:${split}`;
  if (orderedFor.current !== key) {
    resetOrder(listId);
    resetKept(listId);
    orderedFor.current = key;
  }
  const { values: { tickets: priorityTickets } } = usePriorityTickets();
  const priorityEnabled = Boolean(beforeOpen);
  const excluded = useMemo(() => priorityEnabled ? new Set(priorityTickets.map((ticket) => {
    const source = parseSourceKey(ticket.source);
    return rowKey(source.hostId, ticket.issueId, source.connection);
  })) : undefined, [priorityEnabled, priorityTickets]);
  const listData = useFilteredInboxRows(tab, hosts.shown, excluded);
  const { rows } = listData;
  const { act, undo } = useInboxActions();
  const scope = useShortcutScope("inbox", !compact);
  const selectedRowKey = selected ? rowKey(selected.hostId, selected.issueId, selected.connection) : null;
  // A chat's row goes once its request is answered (issue #106); its pane goes with it.
  const shown = selected?.issueId.startsWith(CHAT_INBOX_PREFIX) && !rows.some((row) => row.key === selectedRowKey) ? null : selected;
  // A chat's row has no ticket to give the inbox to: the list stays.
  const panes = inboxPanes(width, Boolean(shown) && !shown!.issueId.startsWith(CHAT_INBOX_PREFIX));
  const paneTicket = !compact && shown && !shown.issueId.startsWith(CHAT_INBOX_PREFIX) && !isNoticeId(shown.issueId) ? shown : null;
  const paneKey = paneTicket ? rowKey(paneTicket.hostId, paneTicket.issueId, paneTicket.connection) : null;
  useEffect(() => {
    if (!compact) onPaneTicket?.(paneTicket);
  }, [paneKey, compact]);
  const listAlone = !compact && panes.mode === "list";
  // A local chat's row (its agent asks a permission, issue #106) opens that chat in the panel or the
  // sheet, where the permission is answered.
  const openChat = useOpenChat();
  const openInboxChat = (source: TicketRef, chatId: string) => {
    openChat(source, chatId);
    if (beforeOpen) open(source.hostId, { screenId: "board", params: { section: "chat", at: String(Date.now()) } });
  };
  // A notification on no ticket (issue #157): read, archived (the next row shown) or marked unread.
  const noticeRow = (key: string | null) => (key ? rows.find((row) => row.key === key) ?? null : null);
  const archiveNotice = (row: (typeof rows)[number]) => {
    const next = nextAfter(rows, row.key, (candidate) => candidate.key);
    act(row, "archive");
    setNoticeKey(null);
    setSelected(!compact && next ? { ...sourceOf(next), issueId: next.issueId, identifier: next.identifier, title: next.title } : null);
  };
  const move = (by: number) => {
    if (rows.length === 0) return false;
    const at = selectedRowKey ? rows.findIndex((row) => row.key === selectedRowKey) : -1;
    const next = rows[at < 0 ? 0 : Math.min(rows.length - 1, Math.max(0, at + by))];
    if (next.key === selectedRowKey) return;
    if (next.unread) act(next, "read");
    setSelected({ ...sourceOf(next), issueId: next.issueId });
  };
  useShortcut("inbox.next", () => move(1), { scope });
  useShortcut("inbox.previous", () => move(-1), { scope });
  useShortcut(
    "inbox.undo",
    () => {
      const row = undo();
      if (!row) return false;
      // The toast offered the same Undo; it is done now.
      dismissUndoToast();
      setSelected({ ...sourceOf(row), issueId: row.issueId });
    },
    { scope },
  );
  const list = (
    <InboxList
      theme={theme}
      compact={compact}
      page={tab}
      list={listData}
      split={split}
      onTab={(next) => { setActive(false); setTab(next); }}
      onSearch={compact ? () => setSearch(true) : undefined}
      searchRef={searchButton}
      sidebar={Boolean(beforeOpen)}
      sidebarKeys={keyboard && !search && !noticeKey}
      priorityDrop={beforeOpen ? drop : undefined}
      prioritySeparated={Boolean(excluded?.size)}
      activeLabel={beforeOpen ? "Running" : undefined}
      active={compact && active ? (beforeOpen
        ? <RunningDrawer theme={theme} drop={drop} onOpen={openActive} />
        : <ActiveTicketsView theme={theme} onOpen={openActive} />) : null}
      onActive={compact ? () => setActive(!active) : undefined}
      onNewIssue={onNewIssue}
      onOpenNavigation={onOpenNavigation}
      selectedKey={compact || !selected ? null : rowKey(selected.hostId, selected.issueId, selected.connection)}
      chatButton={listAlone}
      onOpen={(row) =>
        isNoticeId(row.issueId)
          ? compact
            ? setNoticeKey(row.key)
            : setSelected({ ...sourceOf(row), issueId: row.issueId })
          : row.chatId
          ? (openInboxChat(row, row.chatId), !compact && setSelected({ ...sourceOf(row), issueId: row.issueId }))
          : compact
          ? open(row.hostId, { screenId: "issue", params: { issueId: row.issueId, scope: INBOX_TICKET_SCOPE, ...sourceParams(row), ...(row.identifier ? { identifier: row.identifier } : {}), ...(row.title ? { title: row.title } : {}) } })
          : setSelected({ ...sourceOf(row), issueId: row.issueId })
      }
    />
  );
  if (compact) {
    const notice = noticeRow(noticeKey);
    return (
      <View style={{ flex: 1 }}>
        <View style={{ flex: 1 }} pointerEvents={search ? "none" : "auto"} accessibilityElementsHidden={search} importantForAccessibility={search ? "no-hide-descendants" : "auto"} aria-hidden={search}>
          {beforeOpen && (
            <PriorityDrawer theme={theme} zone={priorityZone} dragging={dragging} onOpen={(ticket) => {
              // The priority review stays with the installation that owns the drawer.
              // The input still carries the ticket's own host and connection for its actions.
              open(opener.here, priorityInput(ticket));
            }} />
          )}
          {list}
        </View>
        {search && (
          <View style={{ position: "absolute", top: 0, right: 0, bottom: 0, left: 0 }}>
            <SearchView theme={theme} compact open={searchOpen} onOpenActive={openActive} onClose={session ? closeSearch : () => setSearch(false)}
              session={session} keyboard={keyboard} />
          </View>
        )}
        <NoticeSheet theme={theme} row={notice} open={Boolean(notice)} onClose={() => setNoticeKey(null)} onArchive={() => notice && archiveNotice(notice)} onUnread={() => (notice && act(notice, "unread"), setNoticeKey(null))} onRead={() => notice && act(notice, "read")} />
      </View>
    );
  }
  const shownNotice = shown && isNoticeId(shown.issueId) ? noticeRow(selectedRowKey) : null;
  return (
    <View style={{ flex: 1, flexDirection: "row", borderTopWidth: 1, borderTopColor: colors.divider }} onLayout={(event) => setWidth(Math.round(event.nativeEvent.layout.width))}>
      {/* The list keeps its place (hidden, not unmounted) while the ticket has the inbox to itself. */}
      <View testID="inbox-list-pane" style={panes.mode === "two" ? { width: panes.listWidth, borderRightWidth: 1, borderRightColor: colors.divider } : panes.mode === "list" ? { flex: 1 } : { display: "none" }}>{list}</View>
      <View testID="inbox-ticket-pane" style={panes.mode === "list" ? { display: "none" } : { flex: 1, minWidth: 0 }}>
        {shown?.issueId.startsWith(CHAT_INBOX_PREFIX) ? (
          <View style={{ flex: 1, backgroundColor: colors.page }}>
            <ScreenBar theme={theme} />
            <View style={{ flex: 1, alignItems: "center", justifyContent: "center", gap: space[3] }}>
              <Text style={{ ...font.body, color: colors.textMuted }}>A chat's agent is waiting for you.</Text>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Open the chat"
                onPress={() => openChat(shown, shown.issueId.slice(CHAT_INBOX_PREFIX.length))}
                style={({ pressed }) => ({ paddingHorizontal: space[3], paddingVertical: space[1.5], borderRadius: radii.md, backgroundColor: pressed ? colors.pressed : colors.primary })}
              >
                <Text style={{ ...font.body, color: colors.primaryText, fontWeight: weight.semibold }}>Open the chat</Text>
              </Pressable>
            </View>
          </View>
        ) : shownNotice ? (
          <NoticePane theme={theme} row={shownNotice} onArchive={() => archiveNotice(shownNotice)} onUnread={() => act(shownNotice, "unread")} onRead={() => act(shownNotice, "read")} footer={<UndoToastRow theme={theme} compact={false} onReopen={setSelected} />} {...(panes.mode === "ticket" ? { onBack: () => setSelected(null) } : {})} />
        ) : shown && !isNoticeId(shown.issueId) ? (
          <InboxTicket
            key={rowKey(shown.hostId, shown.issueId, shown.connection)}
            theme={theme}
            compact={false}
            ticket={shown}
            onSelect={setSelected}
            openScreen={openScreen}
            {...(panes.mode === "ticket" ? { onBack: () => setSelected(null) } : {})}
          />
        ) : (
          <View style={{ flex: 1, backgroundColor: colors.page }}>
            <ScreenBar theme={theme} />
            <View style={{ flex: 1, alignItems: "center", justifyContent: "center" }}>
              <Text style={{ ...font.body, color: colors.textMuted }}>Select a notification to view details</Text>
            </View>
          </View>
        )}
      </View>
    </View>
  );
}
