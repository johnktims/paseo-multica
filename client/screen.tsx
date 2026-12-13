import type { PluginTheme } from "@getpaseo/plugin";
import type { PluginOpenScreenInput, PluginScreenProps } from "@getpaseo/plugin/client";
import { Modal } from "./modal";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { Pressable, ScrollView, Text, View } from "react-native";
import { agentsRpc, prListRpc, type IssueCard, type PrListRow } from "../shared/contracts";
import { AgentsView } from "./agents-view";
import { BoardSection, type DialogTarget } from "./board-section";
import { CreateTicketDialog } from "./create-ticket";
import { closeNewIssue, openNewIssue, useNewIssueOpen } from "./new-issue-draft";
import { HostPip } from "./host-tag";
import { useShownHosts } from "./hosts";
import type { TicketRef } from "./inbox-data";
import { InboxView } from "./inbox-view";
import { PrListView } from "./pr-list";
import { PrBody } from "./pr-screen";
import { useLiveUpdates } from "./live";
import { applyNavTarget, Nav, parseSection, type NavTarget, type Section } from "./nav";
import { useSharedCurrent, useSidebarViewShown } from "./sidebar-presence";
import { useIsLocal } from "./local";
import { ListEmpty, ListError } from "./list-state";
import { useSectionOrder } from "./host-sections";
import { ListSkeleton } from "./skeleton";
import { ScreenRoot } from "./screen-root";
import { parseSourceKey } from "./source-key";
import { callOn, keyFor, recordSource, SourceProvider, useKey, useRpc, useSource, type Source, sourceKey, sourceOf, sourceParams } from "./source";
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
import { ENTRY_PARAM, LIST_PARAM, sectionTitle } from "./screen-title";
import { ChatHome } from "./chat-view";
import { useChatHost, useFabInset, useOpenChat } from "./chat-panel";
import { ScreenBar } from "./screen-bar";
import { font, space, weight } from "./tokens";
import { paletteOf } from "./palette";
import { perfMark } from "./perf";

import { RAIL_WIDTH } from "./pane-layout";

type OpenScreen = (input: PluginOpenScreenInput) => void;

// A ticket shown on wide layouts in place of the section: its host and the board selection it was
// opened from.
type OpenTicket = TicketRef & { scope: string; identifier?: string };
// A pull request shown in place: where it lives, and what it was opened from ("prs", "search", "ticket").
type OpenPr = { source: Source; repo: string; number: number; issueId: string | null; from: string };

// Kept while the app runs, so coming back to the Multica screen lands on the same section.
let rememberedSection: Section = "board";

// Chat is never a section on a wide layout (it is the side panel); a phone may have left it here.
const wideSection = (section: Section): Section => (section === "chat" ? "board" : section);

export function MulticaScreen(props: PluginScreenProps & { openScreen: OpenScreen }) {
  perfMark("screen");
  return (
    <ScreenRoot screenHost={props.host.id} keys={{ theme: props.theme, compact: props.layout.compact }} paseo={{ kind: "screen", hostId: props.host.id, navigation: props.navigation }} chat={{ theme: props.theme, compact: props.layout.compact, params: props.params, openScreen: props.openScreen }}>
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
  const colors = paletteOf(theme);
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
  // Chat on a wide layout is the side panel every Multica screen has (chat-host.tsx, issue #105):
  // asking for the chat section opens it and keeps the section. A phone's Chat is a screen of its own.
  const wideChat = paramSection === "chat" && !layout.compact;
  const [section, setSectionState] = useState<Section>(wideChat ? wideSection(rememberedSection) : (paramSection ?? wideSection(rememberedSection)));
  const chat = useChatHost();
  // The phone's home has the Chat button beside New issue (issue #120), so no floating one.
  const onPhoneHome = layout.compact && !paramSection;
  const { setFabHidden } = chat;
  useEffect(() => {
    setFabHidden(onPhoneHome);
  }, [onPhoneHome]);
  // Bumped to open New chat on a phone's Chat screen.
  const [chatNewRequest, setChatNewRequest] = useState(0);
  const paramTicket: OpenTicket | null =
    params.ticket && !moved && !layout.compact ? { ...recordSource(params, here), issueId: params.ticket, scope: params.scope ?? "all", ...(params.identifier ? { identifier: params.identifier } : {}) } : null;
  const [ticket, setTicket] = useState<OpenTicket | null>(paramTicket);
  // A pull request shown in place on wide layouts, over the section or ticket it was opened from
  // (issue #152): the rail stays and Back returns there, as with a ticket.
  const [pr, setPr] = useState<OpenPr | null>(null);
  // Kept outside the component, so a rotation that redraws this screen in the other layout finds the
  // form open (new-issue-draft.ts).
  const creatingOpen = useNewIssueOpen<{ source: string }>("screen");
  const creating: Source | null = creatingOpen ? parseSourceKey(creatingOpen.meta.source) : null;
  const setCreating = (next: Source | null) => (next ? openNewIssue("screen", `screen:${sourceKey(next)}`, { source: sourceKey(next) }) : closeNewIssue("screen"));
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
    setPr(null);
  }

  // A shortcut's action run from the Command Center (or from another Multica screen) opens this
  // screen with the section, the board view and whether to open the project picker; `at` makes a
  // repeat of the same one count.
  useEffect(() => {
    if (params.boardView === "all" || params.boardView === "mine") {
      applyNavTarget({ section: "board", view: params.boardView }, hosts);
      setSection("board");
    } else if (wideChat) chat.openChat({ startNew: params.chatNew === "1" });
    else if (paramSection) setSection(paramSection);
    if (paramSection === "chat" && layout.compact && params.chatNew === "1") setChatNewRequest(Date.now());
    if (params.projects === "1") setPickerRequest(Date.now());
    // After the section, which clears the ticket.
    if (paramTicket) setTicket(paramTicket);
  }, [paramSection, params.boardView, params.projects, params.at, params.ticket]);

  // The chat opens on the host of the ticket shown in place, and a ticket made from a chat opens here.
  useEffect(() => chat.setViewHost(ticket && !layout.compact ? ticket.hostId : null), [ticket?.hostId, layout.compact]);
  const showTicketRef = useRef<(next: OpenTicket) => void>(() => {});
  useEffect(() => {
    chat.setTicketOpener((source, issueId) => showTicketRef.current({ ...source, issueId, scope: "all" }));
    return () => chat.setTicketOpener(null);
  }, []);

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
    setPr(null);
    rememberTicket(next);
    const ref = { scope: next.scope, ...sourceParams(next), ...(next.identifier ? { identifier: next.identifier } : {}), ...(layout.compact && next.title ? { title: next.title } : {}), ...(layout.compact ? { [LIST_PARAM]: sectionTitle("board", section === "board" ? settings.boardView : undefined) } : {}) };
    if (layout.compact) open(next.hostId, { screenId: "issue", params: { issueId: next.issueId, ...ref } });
    else if (next.hostId === here) setTicket(next);
    else open(next.hostId, { screenId: "board", params: { section, ticket: next.issueId, ...ref, at: String(Date.now()) } });
  }

  showTicketRef.current = showTicket;

  // A pull request opens on its own host: in place here on wide layouts, else as its own screen.
  function showPr(source: Source, row: { repo: string; number: number; issueId?: string | undefined }, from: string) {
    setMovedNote(false);
    if (!layout.compact && source.hostId === here) return setPr({ source, repo: row.repo, number: row.number, issueId: row.issueId ?? null, from });
    open(source.hostId, { screenId: "pr", params: { repo: row.repo, number: String(row.number), ...(row.issueId ? { issueId: row.issueId } : {}), from, ...sourceParams(source) } });
  }

  // A section opens on the host it shows (the board's host; a list's one host), else stays here.
  function navigate(target: NavTarget) {
    setMovedNote(false);
    if (target.section === "chat" && !layout.compact) return chat.toggle();
    if (target.section === "ticket") return showTicket({ ...target.ticket, scope: "all" });
    const board = target.section === "board" ? (target.hostId ?? hosts.board.hostId) : hosts.board.hostId;
    const next = applyNavTarget(target, hosts);
    if (next === "ticket") return;
    const host = sectionHost(next, { here, board, shown: hosts.shown.map((source) => source.hostId) });
    // A phone's title names the entry (issue #154): My issues and Issues are both the board.
    const entry: Record<string, string> = next === "board" && target.section === "board" && target.view ? { [ENTRY_PARAM]: target.view } : {};
    if (layout.compact || host !== here) open(host, { screenId: "board", params: { section: next, ...entry } });
    else setSection(next);
  }

  // Search's results open where they live: a ticket or a PR on its own host, a project as its host's
  // board, an agent at the ticket it works on (else the Agents list).
  const searchOpen: SearchOpen = {
    ticket: (source, ticket) => showTicket({ ...source, ...ticket, scope: "all" }),
    pr: (source, row) => showPr(source, row, "search"),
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
              style={{ paddingVertical: space[3], paddingHorizontal: space[1], borderBottomWidth: 1, borderBottomColor: colors.divider }}
            >
              <View style={{ flexDirection: "row", alignItems: "center", gap: space[2] }}>
                <HostPip color={hosts.tint(source.hostId, theme)} size={8} />
                <Text style={{ color: colors.text, ...font.body }}>{hosts.label(source.hostId)}</Text>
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
            slot={creatingOpen?.slot ?? ""}
            restored={creatingOpen?.restored ?? false}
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
      chatOpen={!layout.compact && chat.open}
      onNavigate={navigate}
      onNewIssue={newIssue}
      onChat={() => chat.openChat()}
    />
  );

  // Phone home: the navigation.
  if (layout.compact && !paramSection) {
    return (
      <View style={{ flex: 1, backgroundColor: colors.page }}>
        {nav}
        {dialogs}
      </View>
    );
  }

  // Wide layouts keep the board once drawn, hidden under a ticket or another section, so coming back
  // to it shows it at once, scrolled where it was (issue #135). A phone's sections are screens of
  // their own.
  const boardShown = !(ticket && !layout.compact) && (section === "board" || (section === "chat" && !layout.compact));
  const keepBoard = !layout.compact;
  const [boardKept, setBoardKept] = useState(keepBoard && boardShown);
  if (keepBoard && boardShown && !boardKept) setBoardKept(true);
  const board = hosts.board;
  const boardSection = (shown: boolean) => (
    <SourceProvider key={sourceKey(board)} source={board}>
      <BoardSection theme={theme} layout={layout} shown={shown} pickerRequest={pickerRequest} onRequestsDone={() => setPickerRequest(0)} onShowTicket={(target: DialogTarget) => showTicket({ ...board, ...target })} />
    </SourceProvider>
  );

  let content;
  if (pr && !layout.compact) {
    const params = { repo: pr.repo, number: String(pr.number), ...(pr.issueId ? { issueId: pr.issueId } : {}), from: pr.from, ...sourceParams(pr.source) };
    content = (
      <SourceProvider source={pr.source}>
        <PrBody theme={theme} compact={false} params={params} openScreen={openScreen} onBack={() => setPr(null)} backLabel={pr.from === "search" ? "Back to search" : pr.from === "prs" ? "Back to pull requests" : "Back to ticket"} />
      </SourceProvider>
    );
  } else if (ticket && !layout.compact) {
    content = (
      <SourceProvider source={sourceOf(ticket)}>
        <TicketPane theme={theme} ticket={ticket} onBack={() => setTicket(null)} backLabel={section === "search" ? "Back to search" : undefined} openScreen={openScreen} onOpenPr={(repo, number, issueId) => showPr(sourceOf(ticket), { repo, number, issueId }, "ticket")} />
      </SourceProvider>
    );
  } else if (section === "search") {
    content = <SearchView theme={theme} compact={layout.compact} open={searchOpen} focusRequest={searchRequest} onClose={layout.compact ? undefined : () => setSection(beforeSearch)} />;
  } else if (section === "chat" && layout.compact) {
    // A phone's Chat screen (the navigation's Chat); elsewhere the chat is the sheet or the panel.
    content = <ChatHome theme={theme} compact mode="screen" newRequest={chatNewRequest} onOpenTicket={(source, issueId) => showTicket({ ...source, issueId, scope: "all" })} />;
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
        onOpenPr={(source, row) => showPr(source, row, "prs")}
        onOpenTicket={(source, row) => showTicket({ ...source, issueId: row.issueId, scope: "all", identifier: row.identifier })}
      />
    );
  } else if (section === "agents") {
    content = <AgentsSection theme={theme} compact={layout.compact} sources={hosts.shown} onOpen={(target) => showTicket({ ...target, scope: "all" })} />;
  } else {
    content = keepBoard ? null : boardSection(true);
  }

  // This screen showed another host's ticket until the picker moved it here.
  let note: ReactNode = null;
  if (movedNote && params.ticket && !layout.compact) {
    const label = params.identifier ?? null;
    note = <MovedNote theme={theme} compact={false} label={label} recordHost={params.host || params.onHost} draft={hasDraft(ticketDraftPrefix(sourceKey(recordSource(params, here)), params.ticket))} openScreen={openScreen} back={{ screenId: "board", params }} />;
  }

  if (layout.compact) {
    return (
      <View style={{ flex: 1, backgroundColor: colors.page }}>
        {content}
        {dialogs}
      </View>
    );
  }
  return (
    <View style={{ flex: 1, flexDirection: "row", backgroundColor: colors.page }}>
      {sidebarShown ? null : <View style={{ width: RAIL_WIDTH, borderRightWidth: 1, borderRightColor: colors.divider }}>{nav}</View>}
      <View style={{ flex: 1, minWidth: 0 }}>
        {note}
        {boardKept ? <View style={{ flex: 1, display: boardShown ? "flex" : "none" }}>{boardSection(boardShown)}</View> : null}
        {content ? <View style={{ flex: 1 }}>{content}</View> : null}
      </View>
      {dialogs}
    </View>
  );
}

// A ticket opened from the board, Working, Agents or a pin, as a full page. Previous / next move
// through the board selection it came from, as far as that list is already loaded.
function TicketPane({ theme, ticket, onBack, backLabel, openScreen, onOpenPr }: { theme: PluginTheme; ticket: OpenTicket; onBack(): void; backLabel?: string; openScreen: OpenScreen; onOpenPr(repo: string, number: number, issueId: string): void }) {
  const queryClient = useQueryClient();
  const issues = queryClient.getQueryData<IssueCard[]>(keyFor(sourceOf(ticket), "issues", ticket.scope));
  useLiveUpdates();
  return <TicketScreen key={ticket.issueId} theme={theme} compact={false} scope={ticket.scope} issueId={ticket.issueId} issues={issues} onBack={onBack} backLabel={backLabel} openScreen={openScreen} onOpenPr={onOpenPr} />;
}

// Pull requests linked to tickets, one list per shown host (each host runs its own gh).
function PrsSection({ theme, compact, sources, onOpenPr, onOpenTicket }: { theme: PluginTheme; compact: boolean; sources: Source[]; onOpenPr(source: Source, row: PrListRow): void; onOpenTicket(source: Source, row: PrListRow): void }) {
  const hosts = useShownHosts();
  // The hosts in the order they answered; one still waiting shows its skeleton below the rest.
  const ordered = useSectionOrder(sources, "pr-list", (source) => callOn(source, prListRpc, {}));
  const bar = compact ? null : <ScreenBar theme={theme} title="Pull requests" />;
  if (sources.length === 1) {
    const [source] = sources;
    return (
      <View style={{ flex: 1 }}>
        {bar}
        <SourceProvider source={source}>
          <PrListView theme={theme} compact={compact} onOpenPr={(row) => onOpenPr(source, row)} onOpenTicket={(row) => onOpenTicket(source, row)} />
        </SourceProvider>
      </View>
    );
  }
  return (
    <View style={{ flex: 1 }}>
      {bar}
      {ordered.map(({ source, landed }) => (
        <SourceProvider key={sourceKey(source)} source={source}>
          {landed ? <Text style={{ color: paletteOf(theme).textMuted, ...font.caption, fontWeight: weight.semibold, paddingHorizontal: compact ? space[3] : space[4], paddingTop: space[3] }}>{hosts.label(source.hostId).toUpperCase()}</Text> : null}
          <PrListView theme={theme} compact={compact} onOpenPr={(row) => onOpenPr(source, row)} onOpenTicket={(row) => onOpenTicket(source, row)} />
        </SourceProvider>
      ))}
    </View>
  );
}

function AgentsSection({ theme, compact, sources, onOpen }: { theme: PluginTheme; compact: boolean; sources: Source[]; onOpen(ticket: TicketRef): void }) {
  const hosts = useShownHosts();
  const fabInset = useFabInset();
  // The hosts in the order they answered; one still waiting shows its skeleton below the rest.
  const ordered = useSectionOrder(sources, "agents", (source) => callOn(source, agentsRpc, {}));
  return (
    <View style={{ flex: 1, backgroundColor: paletteOf(theme).page }}>
    {compact ? null : <ScreenBar theme={theme} title="Agents" />}
    <ScrollView style={{ flex: 1, backgroundColor: paletteOf(theme).page }} contentContainerStyle={{ padding: compact ? space[3] : space[6], paddingBottom: Math.max(compact ? space[3] : space[6], fabInset), gap: space[4] }}>
      {ordered.map(({ source, landed }) => (
        <SourceProvider key={sourceKey(source)} source={source}>
          {hosts.multi && landed && <Text style={{ color: paletteOf(theme).textMuted, ...font.caption, fontWeight: weight.semibold }}>{hosts.label(source.hostId).toUpperCase()}</Text>}
          <HostAgents theme={theme} onOpen={(issueId) => onOpen({ ...source, issueId })} />
        </SourceProvider>
      ))}
    </ScrollView>
    </View>
  );
}

function HostAgents({ theme, onOpen }: { theme: PluginTheme; onOpen(issueId: string): void }) {
  const qk = useKey();
  const getAgents = useRpc(agentsRpc);
  const live = useLiveUpdates();
  const agents = useQuery({ queryKey: qk("agents"), queryFn: () => getAgents({}), refetchInterval: live.live ? false : 30_000 });
  const local = useIsLocal();
  const source = useSource();
  const openChat = useOpenChat();
  if (agents.error && !agents.data) return <ListError theme={theme} message={agents.error.message} onRetry={() => void agents.refetch()} />;
  if (!agents.data) return <ListSkeleton theme={theme} />;
  if (agents.data.length === 0) return <ListEmpty theme={theme} title="No agents yet" hint={local ? "Turn on an agent provider in Paseo's Settings → Providers; its agents show here." : "Agents created in Multica show here."} />;
  return <AgentsView theme={theme} agents={agents.data} onOpenIssue={onOpen} onOpenChat={(chatId) => openChat(source, chatId)} />;
}
