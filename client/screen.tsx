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
import { ListEmpty, ListError } from "./list-state";
import { ScreenRoot } from "./screen-root";
import { keyFor, SourceProvider, useKey, useRpc, type Source, sourceKey, sourceOf, sourceParams } from "./source";
import { TicketScreen } from "./ticket-screen";
import { applyChange } from "./view-prefs-model";
import { updateViewSettings, useViewSettings } from "./view-prefs";
import { WorkingView } from "./working-view";
import { useShortcut } from "./shortcut-runtime";

const RAIL_WIDTH = 240;

type OpenScreen = (input: PluginOpenScreenInput) => void;

// A ticket shown on wide layouts in place of the section: its host and the board selection it was
// opened from.
type OpenTicket = TicketRef & { scope: string; identifier?: string };

// Kept while the app runs, so coming back to the Multica screen lands on the same section.
let rememberedSection: Section = "board";

export function MulticaScreen(props: PluginScreenProps & { openScreen: OpenScreen }) {
  return (
    <ScreenRoot screenHost={props.host.id} keys={{ theme: props.theme, compact: props.layout.compact }}>
      <MulticaHome {...props} />
    </ScreenRoot>
  );
}

// Remembers a ticket as the one to reopen from the sidebar, on its own host.
export function rememberTicket(ticket: OpenTicket) {
  updateViewSettings((current) => applyChange(current, sourceKey(ticket), { lastTicket: { issueId: ticket.issueId, scope: ticket.scope, ...(ticket.identifier ? { identifier: ticket.identifier } : {}) } }));
}

function MulticaHome({ theme, layout, params, openScreen }: PluginScreenProps & { openScreen: OpenScreen }) {
  const { colors } = theme;
  const hosts = useShownHosts();
  // The Multica sidebar view, when it is the selected Paseo sidebar view, replaces the rail.
  const sidebarShown = useSidebarViewShown();
  const { settings } = useViewSettings();
  // `section` in the params comes from the phone home screen, the sidebar view and older pushes
  // (`view: "inbox"`). On a phone, no section means the navigation itself.
  const paramSection = parseSection(params.section) ?? (params.view === "inbox" ? "inbox" : null);
  const [section, setSectionState] = useState<Section>(paramSection ?? rememberedSection);
  const [ticket, setTicket] = useState<OpenTicket | null>(null);
  const [creating, setCreating] = useState<Source | null>(null);
  const [choosingHost, setChoosingHost] = useState(false);
  // Bumped by the Search and Projects shortcuts: the board focuses its search or opens its picker.
  const [searchRequest, setSearchRequest] = useState(0);
  const [pickerRequest, setPickerRequest] = useState(0);
  const shownNav = layout.compact ? null : { section, view: settings.boardView };
  useSharedCurrent(shownNav, shownNav ? `${shownNav.section}/${shownNav.view}` : "");

  function setSection(next: Section) {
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
    } else if (paramSection) setSection(paramSection);
    if (params.projects === "1") setPickerRequest(Date.now());
  }, [paramSection, params.boardView, params.projects, params.at]);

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
  useShortcut("search", () => {
    navigate({ section: "board" });
    setSearchRequest(Date.now());
  });

  // The sidebar view's New issue.
  useEffect(() => {
    if (params.create === "1") newIssue();
  }, [params.create, params.at]);

  function showTicket(next: OpenTicket) {
    rememberTicket(next);
    if (layout.compact) openScreen({ screenId: "issue", params: { issueId: next.issueId, scope: next.scope, ...sourceParams(next), ...(next.identifier ? { identifier: next.identifier } : {}) } });
    else setTicket(next);
  }

  function navigate(target: NavTarget) {
    if (target.section === "ticket") return showTicket({ ...target.ticket, scope: "all" });
    const next = applyNavTarget(target, hosts);
    if (next === "ticket") return;
    if (layout.compact) openScreen({ screenId: "board", params: { section: next } });
    else setSection(next);
  }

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
        <TicketPane theme={theme} ticket={ticket} onBack={() => setTicket(null)} openScreen={openScreen} />
      </SourceProvider>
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
        onOpenPr={(source, row) => openScreen({ screenId: "pr", params: { repo: row.repo, number: String(row.number), issueId: row.issueId, ...sourceParams(source) } })}
        onOpenTicket={(source, row) => showTicket({ ...source, issueId: row.issueId, scope: "all", identifier: row.identifier })}
      />
    );
  } else if (section === "agents") {
    content = <AgentsSection theme={theme} compact={layout.compact} sources={hosts.shown} onOpen={(target) => showTicket({ ...target, scope: "all" })} />;
  } else {
    const board = hosts.board;
    content = (
      <SourceProvider key={sourceKey(board)} source={board}>
        <BoardSection theme={theme} layout={layout} searchRequest={searchRequest} pickerRequest={pickerRequest} onRequestsDone={() => { setSearchRequest(0); setPickerRequest(0); }} onShowTicket={(target: DialogTarget) => showTicket({ ...board, ...target })} />
      </SourceProvider>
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
  return (
    <View style={{ flex: 1, flexDirection: "row", backgroundColor: colors.surface0 }}>
      {sidebarShown ? null : <View style={{ width: RAIL_WIDTH, borderRightWidth: 1, borderRightColor: colors.border }}>{nav}</View>}
      <View style={{ flex: 1 }}>{content}</View>
      {dialogs}
    </View>
  );
}

// A ticket opened from the board, Working, Agents or a pin, as a full page. Previous / next move
// through the board selection it came from, as far as that list is already loaded.
function TicketPane({ theme, ticket, onBack, openScreen }: { theme: PluginTheme; ticket: OpenTicket; onBack(): void; openScreen: OpenScreen }) {
  const queryClient = useQueryClient();
  const issues = queryClient.getQueryData<IssueCard[]>(keyFor(sourceOf(ticket), "issues", ticket.scope));
  useLiveUpdates();
  return <TicketScreen key={ticket.issueId} theme={theme} compact={false} scope={ticket.scope} issueId={ticket.issueId} issues={issues} onBack={onBack} openScreen={openScreen} />;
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
  if (agents.error && !agents.data) return <ListError theme={theme} message={agents.error.message} onRetry={() => void agents.refetch()} />;
  if (!agents.data) return <Loading />;
  if (agents.data.length === 0) return <ListEmpty theme={theme} title="No agents yet" hint="Agents created in Multica show here." />;
  return <AgentsView theme={theme} agents={agents.data} onOpenIssue={onOpen} />;
}
