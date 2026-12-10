import type { PluginTheme } from "@getpaseo/plugin";
import type { PluginOpenScreenInput, PluginScreenProps } from "@getpaseo/plugin/client";
import { Loading } from "@getpaseo/plugin/client/ui";
import { Modal } from "./modal";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { Pressable, ScrollView, Text, View } from "react-native";
import { agentsRpc, type IssueCard, type PrListRow } from "../shared/contracts";
import { AgentsView } from "./agents-view";
import { BoardSection, type DialogTarget } from "./board-section";
import { CreateTicketDialog } from "./create-ticket";
import { HostPip } from "./host-tag";
import { useShownHosts } from "./hosts";
import type { TicketRef } from "./inbox-data";
import { InboxView } from "./inbox-view";
import { PrListView } from "./pr-list";
import { useLiveUpdates } from "./live";
import { applyNavTarget, Nav, parseSection, type NavTarget, type Section } from "./nav";
import { useSharedCurrent, useSidebarViewShown } from "./sidebar-presence";
import { useIsLocal } from "./local";
import { ListEmpty, ListError } from "./list-state";
import { ScreenRoot } from "./screen-root";
import { keyFor, recordSource, SourceProvider, useKey, useRpc, type Source, sourceKey, sourceOf, sourceParams } from "./source";
import { useOpenOn } from "./open-on";
import { MovedNote } from "./moved-note";
import { hasDraft, ticketDraftPrefix } from "./drafts";
import { movedByPicker, sectionHost } from "./routing";
import { TicketScreen } from "./ticket-screen";
import { applyChange } from "./view-prefs-model";
import { updateViewSettings, useViewSettings } from "./view-prefs";
import { WorkingView } from "./working-view";
import { useShortcut } from "./shortcut-runtime";
import { SearchView, type SearchOpen } from "./search-view";
import { selectionKey } from "./picker";
import { ISSUES_LIST, LIST_PARAM } from "./screen-title";
import { ChatHome, ChatPanelContext, CHAT_PANEL_WIDTH } from "./chat-view";
import { updateChatPrefs, useChatPrefs } from "./chat-data";

const RAIL_WIDTH = 240;

type OpenScreen = (input: PluginOpenScreenInput) => void;

// A ticket shown on wide layouts in place of the section: its host and the board selection it was
// opened from.
type OpenTicket = TicketRef & { scope: string; identifier?: string };

// Kept while the app runs, so coming back to the Multica screen lands on the same section.
let rememberedSection: Section = "board";

export function MulticaScreen(props: PluginScreenProps & { openScreen: OpenScreen }) {
  return (
    <ScreenRoot screenHost={props.host.id} keys={{ theme: props.theme, compact: props.layout.compact }} paseo={{ kind: "screen", hostId: props.host.id, navigation: props.navigation }}>
      <MulticaHome {...props} />
    </ScreenRoot>
  );
}

// Remembers a ticket as the one to reopen from the sidebar, on its own host.
export function rememberTicket(ticket: OpenTicket) {
  updateViewSettings((current) => applyChange(current, sourceKey(ticket), { lastTicket: { issueId: ticket.issueId, scope: ticket.scope, ...(ticket.identifier ? { identifier: ticket.identifier } : {}) } }));
}

// `params.ticket` (with `scope`, `host`, `connection`, `identifier`) opens with that ticket shown, on
// wide layouts: a ticket of another host opens this screen on that host (routing.ts).
export function MulticaHome({ theme, layout, params, openScreen }: Pick<PluginScreenProps, "theme" | "layout" | "params"> & { openScreen: OpenScreen }) {
  const { colors } = theme;
  const hosts = useShownHosts();
  const here = hosts.screenHost;
  const open = useOpenOn(openScreen, here);
  // Paseo's host picker moved this screen here from the host it was opened on: show this host
  // (turned on, and as the board), never the other host's ticket.
  const moved = movedByPicker(params, here);
  useEffect(() => {
    if (moved) hosts.focus(here);
  }, [moved, here]);
  // Its note about the ticket it showed, until you go somewhere from here.
  const [movedNote, setMovedNote] = useState(moved && Boolean(params.ticket));
  // The Multica sidebar view, when it is the selected Paseo sidebar view, replaces the rail.
  const sidebarShown = useSidebarViewShown();
  const { settings } = useViewSettings();
  // `section` in the params comes from the phone home screen, the sidebar view and older pushes
  // (`view: "inbox"`). On a phone, no section means the navigation itself.
  const paramSection = parseSection(params.section) ?? (params.view === "inbox" ? "inbox" : null);
  // Chat on a wide layout is a side panel beside the section (issue #100): asking for the chat
  // section opens the panel and keeps the section; expanding it shows chat in the section's place.
  const wideChat = paramSection === "chat" && !layout.compact;
  const [section, setSectionState] = useState<Section>(wideChat ? rememberedSection : (paramSection ?? rememberedSection));
  const chatPrefs = useChatPrefs();
  // Where collapsing the expanded chat goes back to: the section and the ticket open in it.
  const [beforeChat, setBeforeChat] = useState<{ section: Section; ticket: OpenTicket | null }>({ section: "board", ticket: null });
  // Bumped to open New chat (Mod+Shift+J, the Command Center).
  const [chatNewRequest, setChatNewRequest] = useState(0);
  const paramTicket: OpenTicket | null =
    params.ticket && !moved && !layout.compact ? { ...recordSource(params, here), issueId: params.ticket, scope: params.scope ?? "all", ...(params.identifier ? { identifier: params.identifier } : {}) } : null;
  const [ticket, setTicket] = useState<OpenTicket | null>(paramTicket);
  const [creating, setCreating] = useState<Source | null>(null);
  const [choosingHost, setChoosingHost] = useState(false);
  // Bumped by the Search shortcut (focuses Search's input) and the Projects one (the board opens its
  // picker).
  const [searchRequest, setSearchRequest] = useState(0);
  const [pickerRequest, setPickerRequest] = useState(0);
  // Where Esc on an empty Search input goes back to (wide layouts).
  const [beforeSearch, setBeforeSearch] = useState<Section>("board");
  const shownNav = layout.compact ? null : { section, view: settings.boardView };
  useSharedCurrent(shownNav, shownNav ? `${shownNav.section}/${shownNav.view}` : "");

  function setSection(next: Section) {
    if (next === "search" && section !== "search") setBeforeSearch(section);
    rememberedSection = next;
    setSectionState(next);
    setTicket(null);
  }

  // A shortcut's action run from the Command Center (or from another Multica screen) opens this
  // screen with the section, the board view and whether to open the project picker; `at` makes a
  // repeat of the same one count.
  useEffect(() => {
    if (params.boardView === "all" || params.boardView === "mine") {
      applyNavTarget({ section: "board", view: params.boardView }, hosts);
      setSection("board");
    } else if (wideChat) openChat(params.chatNew === "1");
    else if (paramSection) setSection(paramSection);
    if (paramSection === "chat" && layout.compact && params.chatNew === "1") setChatNewRequest(Date.now());
    // Mod+J, Mod+Shift+J and G C from the Command Center or another screen.
    if (params.chat === "toggle") toggleChat();
    else if (params.chat === "open" || params.chat === "new") openChat(params.chat === "new");
    if (params.projects === "1") setPickerRequest(Date.now());
    // After the section, which clears the ticket.
    if (paramTicket) setTicket(paramTicket);
  }, [paramSection, params.boardView, params.projects, params.at, params.ticket, params.chat]);

  // Keyboard: go to a section in place, on the hosts the navigation shows.
  useShortcut("go.inbox", () => navigate({ section: "inbox" }));
  useShortcut("go.my-issues", () => navigate({ section: "board", view: "mine" }));
  useShortcut("go.issues", () => navigate({ section: "board", view: "all" }));
  useShortcut("go.projects", () => {
    navigate({ section: "board" });
    setPickerRequest(Date.now());
  });
  useShortcut("go.pull-requests", () => navigate({ section: "prs" }));
  useShortcut("go.agents", () => navigate({ section: "agents" }));
  useShortcut("go.working", () => navigate({ section: "working" }));
  useShortcut("issue.create", () => newIssue());
  useShortcut("chat.toggle", () => toggleChat());
  useShortcut("chat.new", () => openChat(true));
  useShortcut("go.chat", () => openChat());
  // The Paseo section is part of the navigation: expand it, and on a phone show the navigation.
  useShortcut("go.paseo", () => {
    updateViewSettings((current) => (current.paseoOpen ? current : { ...current, paseoOpen: true }));
    if (layout.compact && paramSection) open(here, { screenId: "board", params: {} });
  });
  useShortcut("search", () => {
    navigate({ section: "search" });
    setSearchRequest(Date.now());
  });

  // The sidebar view's New issue.
  useEffect(() => {
    if (params.create === "1") newIssue();
  }, [params.create, params.at]);

  // A ticket opens on its own host, so Paseo's header names it: its own screen on a phone; on wide
  // layouts in place here, or, for another host's ticket, this screen on that host.
  function showTicket(next: OpenTicket) {
    setMovedNote(false);
    rememberTicket(next);
    const ref = { scope: next.scope, ...sourceParams(next), ...(next.identifier ? { identifier: next.identifier } : {}), ...(layout.compact && next.title ? { title: next.title } : {}), ...(layout.compact ? { [LIST_PARAM]: ISSUES_LIST } : {}) };
    if (layout.compact) open(next.hostId, { screenId: "issue", params: { issueId: next.issueId, ...ref } });
    else if (next.hostId === here) setTicket(next);
    else open(next.hostId, { screenId: "board", params: { section, ticket: next.issueId, ...ref, at: String(Date.now()) } });
  }

  // Chat (issue #100). Wide: the side panel opens or closes (from the full-screen chat, back to the
  // section it was expanded from). Phone: the Chat screen.
  function toggleChat() {
    if (layout.compact) return openChat();
    if (section === "chat") {
      backFromChat();
      updateChatPrefs({ open: false });
    } else updateChatPrefs({ open: !chatPrefs.open });
  }

  function openChat(startNew = false) {
    if (layout.compact) {
      if (paramSection === "chat") {
        if (startNew) setChatNewRequest(Date.now());
      } else open(here, { screenId: "board", params: { section: "chat", ...(startNew ? { chatNew: "1" } : {}), at: String(Date.now()) } });
      return;
    }
    if (section !== "chat") updateChatPrefs({ open: true });
    if (startNew) setChatNewRequest(Date.now());
  }

  function expandChat() {
    setBeforeChat({ section, ticket });
    setSection("chat");
  }

  function backFromChat() {
    setSection(beforeChat.section);
    if (beforeChat.ticket) setTicket(beforeChat.ticket);
  }

  function collapseChat() {
    backFromChat();
    updateChatPrefs({ open: true });
  }

  // A section opens on the host it shows (the board's host; a list's one host), else stays here.
  function navigate(target: NavTarget) {
    setMovedNote(false);
    if (target.section === "chat" && !layout.compact) return toggleChat();
    if (target.section === "ticket") return showTicket({ ...target.ticket, scope: "all" });
    const board = target.section === "board" ? (target.hostId ?? hosts.board.hostId) : hosts.board.hostId;
    const next = applyNavTarget(target, hosts);
    if (next === "ticket") return;
    const host = sectionHost(next, { here, board, shown: hosts.shown.map((source) => source.hostId) });
    if (layout.compact || host !== here) open(host, { screenId: "board", params: { section: next } });
    else setSection(next);
  }

  // Search's results open where they live: a ticket or a PR on its own host, a project as its host's
  // board, an agent at the ticket it works on (else the Agents list).
  const searchOpen: SearchOpen = {
    ticket: (source, ticket) => showTicket({ ...source, ...ticket, scope: "all" }),
    pr: (source, row) => open(source.hostId, { screenId: "pr", params: { repo: row.repo, number: String(row.number), issueId: row.issueId, ...sourceParams(source) } }),
    project: (source, projectId) => navigate({ section: "board", view: "all", hostId: source.hostId, selection: selectionKey({ kind: "project", id: projectId }) }),
    agent: (source, agent) => {
      const run = agent.activeRuns.find((item) => item.issueId) ?? agent.lastRun;
      if (run?.issueId) showTicket({ ...source, issueId: run.issueId, scope: "all", ...(run.issueIdentifier ? { identifier: run.issueIdentifier } : {}) });
      else navigate({ section: "agents" });
    },
  };

  function newIssue() {
    if (hosts.multi) setChoosingHost(true);
    else setCreating(hosts.shown[0]);
  }

  const dialogs = (
    <>
      <Modal title="New issue on which host?" open={choosingHost} onOpenChange={(open) => !open && setChoosingHost(false)}>
        <Modal.Content>
          {hosts.shown.map((source) => (
            <Pressable
              key={source.hostId}
              accessibilityRole="button"
              accessibilityLabel={`New issue on ${hosts.label(source.hostId)}`}
              onPress={() => {
                setChoosingHost(false);
                setCreating(source);
              }}
              style={{ paddingVertical: 12, paddingHorizontal: 4, borderBottomWidth: 1, borderBottomColor: colors.border }}
            >
              <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
                <HostPip color={hosts.tint(source.hostId, theme)} size={8} />
                <Text style={{ color: colors.foreground, fontSize: 15 }}>{hosts.label(source.hostId)}</Text>
              </View>
            </Pressable>
          ))}
        </Modal.Content>
      </Modal>
      {creating && (
        <SourceProvider source={creating}>
          <CreateTicketDialog
            theme={theme}
            compact={layout.compact}
            open
            project={null}
            onClose={() => setCreating(null)}
            onCreated={(issueId) => showTicket({ ...creating, issueId, scope: "all" })}
          />
        </SourceProvider>
      )}
    </>
  );

  const nav = (
    <Nav
      theme={theme}
      compact={layout.compact}
      current={layout.compact ? null : { section, view: settings.boardView }}
      chatOpen={!layout.compact && chatPrefs.open}
      onNavigate={navigate}
      onNewIssue={newIssue}
    />
  );

  // Phone home: the navigation.
  if (layout.compact && !paramSection) {
    return (
      <View style={{ flex: 1, backgroundColor: colors.surface0 }}>
        {nav}
        {dialogs}
      </View>
    );
  }

  let content;
  if (ticket && !layout.compact) {
    content = (
      <SourceProvider source={sourceOf(ticket)}>
        <TicketPane theme={theme} ticket={ticket} onBack={() => setTicket(null)} backLabel={section === "search" ? "Back to search" : undefined} openScreen={openScreen} />
      </SourceProvider>
    );
  } else if (section === "search") {
    content = <SearchView theme={theme} compact={layout.compact} open={searchOpen} focusRequest={searchRequest} onClose={layout.compact ? undefined : () => setSection(beforeSearch)} />;
  } else if (section === "chat") {
    content = (
      <ChatHome
        theme={theme}
        compact={layout.compact}
        mode={layout.compact ? "screen" : "full"}
        newRequest={chatNewRequest}
        onCollapse={layout.compact ? undefined : collapseChat}
        onClose={layout.compact ? undefined : toggleChat}
        onOpenTicket={(source, issueId) => {
          if (!layout.compact) setSection(beforeChat.section);
          showTicket({ ...source, issueId, scope: "all" });
        }}
      />
    );
  } else if (section === "inbox") {
    content = <InboxView theme={theme} compact={layout.compact} openScreen={openScreen} />;
  } else if (section === "working") {
    content = <WorkingView theme={theme} compact={layout.compact} onOpen={(target) => showTicket({ ...target, scope: "all" })} />;
  } else if (section === "prs") {
    content = (
      <PrsSection
        theme={theme}
        compact={layout.compact}
        sources={hosts.shown}
        onOpenPr={(source, row) => open(source.hostId, { screenId: "pr", params: { repo: row.repo, number: String(row.number), issueId: row.issueId, ...sourceParams(source) } })}
        onOpenTicket={(source, row) => showTicket({ ...source, issueId: row.issueId, scope: "all", identifier: row.identifier })}
      />
    );
  } else if (section === "agents") {
    content = <AgentsSection theme={theme} compact={layout.compact} sources={hosts.shown} onOpen={(target) => showTicket({ ...target, scope: "all" })} />;
  } else {
    const board = hosts.board;
    content = (
      <SourceProvider key={sourceKey(board)} source={board}>
        <BoardSection theme={theme} layout={layout} pickerRequest={pickerRequest} onRequestsDone={() => setPickerRequest(0)} onShowTicket={(target: DialogTarget) => showTicket({ ...board, ...target })} />
      </SourceProvider>
    );
  }

  // This screen showed another host's ticket until the picker moved it here.
  if (movedNote && params.ticket && !layout.compact) {
    const label = params.identifier ?? null;
    content = (
      <View style={{ flex: 1 }}>
        <MovedNote theme={theme} compact={false} label={label} recordHost={params.host || params.onHost} draft={hasDraft(ticketDraftPrefix(sourceKey(recordSource(params, here)), params.ticket))} openScreen={openScreen} back={{ screenId: "board", params }} />
        <View style={{ flex: 1 }}>{content}</View>
      </View>
    );
  }

  if (layout.compact) {
    return (
      <View style={{ flex: 1, backgroundColor: colors.surface0 }}>
        {content}
        {dialogs}
      </View>
    );
  }
  const panelOpen = chatPrefs.open && section !== "chat";
  return (
    <ChatPanelContext.Provider value={{ open: panelOpen || section === "chat", toggle: toggleChat }}>
      <View style={{ flex: 1, flexDirection: "row", backgroundColor: colors.surface0 }}>
        {sidebarShown ? null : <View style={{ width: RAIL_WIDTH, borderRightWidth: 1, borderRightColor: colors.border }}>{nav}</View>}
        <View style={{ flex: 1, minWidth: 0 }}>{content}</View>
        {panelOpen ? (
          <View style={{ width: CHAT_PANEL_WIDTH, borderLeftWidth: 1, borderLeftColor: colors.border }}>
            <ChatHome
              theme={theme}
              compact={false}
              mode="panel"
              newRequest={chatNewRequest}
              onExpand={expandChat}
              onClose={toggleChat}
              onOpenTicket={(source, issueId) => showTicket({ ...source, issueId, scope: "all" })}
            />
          </View>
        ) : null}
        {dialogs}
      </View>
    </ChatPanelContext.Provider>
  );
}

// A ticket opened from the board, Working, Agents or a pin, as a full page. Previous / next move
// through the board selection it came from, as far as that list is already loaded.
function TicketPane({ theme, ticket, onBack, backLabel, openScreen }: { theme: PluginTheme; ticket: OpenTicket; onBack(): void; backLabel?: string; openScreen: OpenScreen }) {
  const queryClient = useQueryClient();
  const issues = queryClient.getQueryData<IssueCard[]>(keyFor(sourceOf(ticket), "issues", ticket.scope));
  useLiveUpdates();
  return <TicketScreen key={ticket.issueId} theme={theme} compact={false} scope={ticket.scope} issueId={ticket.issueId} issues={issues} onBack={onBack} backLabel={backLabel} openScreen={openScreen} />;
}

// Pull requests linked to tickets, one list per shown host (each host runs its own gh).
function PrsSection({ theme, compact, sources, onOpenPr, onOpenTicket }: { theme: PluginTheme; compact: boolean; sources: Source[]; onOpenPr(source: Source, row: PrListRow): void; onOpenTicket(source: Source, row: PrListRow): void }) {
  const hosts = useShownHosts();
  if (sources.length === 1) {
    const [source] = sources;
    return (
      <SourceProvider source={source}>
        <PrListView theme={theme} compact={compact} onOpenPr={(row) => onOpenPr(source, row)} onOpenTicket={(row) => onOpenTicket(source, row)} />
      </SourceProvider>
    );
  }
  return (
    <View style={{ flex: 1 }}>
      {sources.map((source) => (
        <SourceProvider key={sourceKey(source)} source={source}>
          <Text style={{ color: theme.colors.foregroundMuted, fontSize: 12, fontWeight: "600", paddingHorizontal: compact ? 12 : 16, paddingTop: 12 }}>{hosts.label(source.hostId).toUpperCase()}</Text>
          <PrListView theme={theme} compact={compact} onOpenPr={(row) => onOpenPr(source, row)} onOpenTicket={(row) => onOpenTicket(source, row)} />
        </SourceProvider>
      ))}
    </View>
  );
}

function AgentsSection({ theme, compact, sources, onOpen }: { theme: PluginTheme; compact: boolean; sources: Source[]; onOpen(ticket: TicketRef): void }) {
  const hosts = useShownHosts();
  return (
    <ScrollView style={{ flex: 1, backgroundColor: theme.colors.surface0 }} contentContainerStyle={{ padding: compact ? 12 : 24, gap: 16 }}>
      {sources.map((source) => (
        <SourceProvider key={sourceKey(source)} source={source}>
          {hosts.multi && <Text style={{ color: theme.colors.foregroundMuted, fontSize: 12, fontWeight: "600" }}>{hosts.label(source.hostId).toUpperCase()}</Text>}
          <HostAgents theme={theme} onOpen={(issueId) => onOpen({ ...source, issueId })} />
        </SourceProvider>
      ))}
    </ScrollView>
  );
}

function HostAgents({ theme, onOpen }: { theme: PluginTheme; onOpen(issueId: string): void }) {
  const qk = useKey();
  const getAgents = useRpc(agentsRpc);
  const live = useLiveUpdates();
  const agents = useQuery({ queryKey: qk("agents"), queryFn: () => getAgents({}), refetchInterval: live.live ? false : 30_000 });
  const local = useIsLocal();
  if (agents.error && !agents.data) return <ListError theme={theme} message={agents.error.message} onRetry={() => void agents.refetch()} />;
  if (!agents.data) return <Loading />;
  if (agents.data.length === 0) return <ListEmpty theme={theme} title="No agents yet" hint={local ? "Turn on an agent provider in Paseo's Settings → Providers; its agents show here." : "Agents created in Multica show here."} />;
  return <AgentsView theme={theme} agents={agents.data} onOpenIssue={onOpen} />;
}
