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
import { useShownHosts } from "./hosts";
import type { TicketRef } from "./inbox-data";
import { InboxView } from "./inbox-view";
import { PrListView } from "./pr-list";
import { useLiveUpdates } from "./live";
import { applyNavTarget, Nav, parseSection, type NavTarget, type Section } from "./nav";
import { ScreenRoot } from "./screen-root";
import { keyFor, SourceProvider, useKey, useRpc, type Source } from "./source";
import { TicketScreen } from "./ticket-screen";
import { applyChange } from "./view-prefs-model";
import { updateViewSettings, useViewSettings } from "./view-prefs";
import { WorkingView } from "./working-view";

const RAIL_WIDTH = 240;

type OpenScreen = (input: PluginOpenScreenInput) => void;

// A ticket shown on wide layouts in place of the section: its host and the board selection it was
// opened from.
type OpenTicket = TicketRef & { scope: string; identifier?: string };

// Kept while the app runs, so coming back to the Multica screen lands on the same section.
let rememberedSection: Section = "board";

export function MulticaScreen(props: PluginScreenProps & { openScreen: OpenScreen }) {
  return (
    <ScreenRoot screenHost={props.host.id}>
      <MulticaHome {...props} />
    </ScreenRoot>
  );
}

// Remembers a ticket as the one to reopen from the sidebar, on its own host.
export function rememberTicket(ticket: OpenTicket) {
  updateViewSettings((current) => applyChange(current, ticket.hostId, { lastTicket: { issueId: ticket.issueId, scope: ticket.scope } }));
}

function MulticaHome({ theme, layout, params, openScreen }: PluginScreenProps & { openScreen: OpenScreen }) {
  const { colors } = theme;
  const hosts = useShownHosts();
  const { settings } = useViewSettings();
  // `section` in the params comes from the phone home screen, the sidebar view and older pushes
  // (`view: "inbox"`). On a phone, no section means the navigation itself.
  const paramSection = parseSection(params.section) ?? (params.view === "inbox" ? "inbox" : null);
  const [section, setSectionState] = useState<Section>(paramSection ?? rememberedSection);
  const [ticket, setTicket] = useState<OpenTicket | null>(null);
  const [creating, setCreating] = useState<{ hostId: string } | null>(null);
  const [choosingHost, setChoosingHost] = useState(false);

  function setSection(next: Section) {
    rememberedSection = next;
    setSectionState(next);
    setTicket(null);
  }

  useEffect(() => {
    if (paramSection) setSection(paramSection);
  }, [paramSection]);

  // The sidebar view's New issue.
  useEffect(() => {
    if (params.create === "1") newIssue();
  }, [params.create]);

  function showTicket(next: OpenTicket) {
    rememberTicket(next);
    if (layout.compact) openScreen({ screenId: "issue", params: { issueId: next.issueId, scope: next.scope, host: next.hostId, ...(next.identifier ? { identifier: next.identifier } : {}) } });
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
    else setCreating({ hostId: hosts.shown[0].hostId });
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
                setCreating({ hostId: source.hostId });
              }}
              style={{ paddingVertical: 12, paddingHorizontal: 4, borderBottomWidth: 1, borderBottomColor: colors.border }}
            >
              <Text style={{ color: colors.foreground, fontSize: 15 }}>{hosts.label(source.hostId)}</Text>
            </Pressable>
          ))}
        </Modal.Content>
      </Modal>
      {creating && (
        <SourceProvider source={{ hostId: creating.hostId }}>
          <CreateTicketDialog
            theme={theme}
            compact={layout.compact}
            open
            project={null}
            onClose={() => setCreating(null)}
            onCreated={(issueId) => showTicket({ hostId: creating.hostId, issueId, scope: "all" })}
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
      <SourceProvider source={{ hostId: ticket.hostId }}>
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
        onOpenPr={(hostId, row) => openScreen({ screenId: "pr", params: { repo: row.repo, number: String(row.number), issueId: row.issueId, host: hostId } })}
        onOpenTicket={(hostId, row) => showTicket({ hostId, issueId: row.issueId, scope: "all", identifier: row.identifier })}
      />
    );
  } else if (section === "agents") {
    content = <AgentsSection theme={theme} compact={layout.compact} sources={hosts.shown} onOpen={(target) => showTicket({ ...target, scope: "all" })} />;
  } else {
    const board = hosts.board;
    content = (
      <SourceProvider key={board.hostId} source={board}>
        <BoardSection theme={theme} layout={layout} onShowTicket={(target: DialogTarget) => showTicket({ hostId: board.hostId, ...target })} />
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
      <View style={{ width: RAIL_WIDTH, borderRightWidth: 1, borderRightColor: colors.border }}>{nav}</View>
      <View style={{ flex: 1 }}>{content}</View>
      {dialogs}
    </View>
  );
}

// A ticket opened from the board, Working, Agents or a pin, as a full page. Previous / next move
// through the board selection it came from, as far as that list is already loaded.
function TicketPane({ theme, ticket, onBack, openScreen }: { theme: PluginTheme; ticket: OpenTicket; onBack(): void; openScreen: OpenScreen }) {
  const queryClient = useQueryClient();
  const issues = queryClient.getQueryData<IssueCard[]>(keyFor({ hostId: ticket.hostId }, "issues", ticket.scope));
  useLiveUpdates();
  return <TicketScreen key={ticket.issueId} theme={theme} compact={false} scope={ticket.scope} issueId={ticket.issueId} issues={issues} onBack={onBack} openScreen={openScreen} />;
}

// Pull requests linked to tickets, one list per shown host (each host runs its own gh).
function PrsSection({ theme, compact, sources, onOpenPr, onOpenTicket }: { theme: PluginTheme; compact: boolean; sources: Source[]; onOpenPr(hostId: string, row: PrListRow): void; onOpenTicket(hostId: string, row: PrListRow): void }) {
  const hosts = useShownHosts();
  if (sources.length === 1) {
    const [source] = sources;
    return (
      <SourceProvider source={source}>
        <PrListView theme={theme} compact={compact} onOpenPr={(row) => onOpenPr(source.hostId, row)} onOpenTicket={(row) => onOpenTicket(source.hostId, row)} />
      </SourceProvider>
    );
  }
  return (
    <View style={{ flex: 1 }}>
      {sources.map((source) => (
        <SourceProvider key={source.hostId} source={source}>
          <Text style={{ color: theme.colors.foregroundMuted, fontSize: 12, fontWeight: "600", paddingHorizontal: compact ? 12 : 16, paddingTop: 12 }}>{hosts.label(source.hostId).toUpperCase()}</Text>
          <PrListView theme={theme} compact={compact} onOpenPr={(row) => onOpenPr(source.hostId, row)} onOpenTicket={(row) => onOpenTicket(source.hostId, row)} />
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
        <SourceProvider key={source.hostId} source={source}>
          {hosts.multi && <Text style={{ color: theme.colors.foregroundMuted, fontSize: 12, fontWeight: "600" }}>{hosts.label(source.hostId).toUpperCase()}</Text>}
          <HostAgents theme={theme} onOpen={(issueId) => onOpen({ hostId: source.hostId, issueId })} />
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
  if (agents.error) return <Text style={{ color: theme.colors.statusDanger }}>{agents.error.message}</Text>;
  if (!agents.data) return <Loading />;
  return <AgentsView theme={theme} agents={agents.data} onOpenIssue={onOpen} />;
}
