// The navigation's "Paseo" section (issue #63): the Paseo workspaces of the hosts the navigation
// has on, grouped by project, each with its agents and terminals, opened through Paseo's own
// navigation. It reads Paseo's plugin state hooks, which span every connected host in a sidebar view
// and in a screen alike, filtered to the hosts that are on. Nothing here creates a workspace or a
// project; "+" on a workspace opens a terminal in that workspace, "+" on a project starts Paseo's own
// New workspace flow. Where a ticket's run directory is inside a workspace, the row shows its key.
import type { PluginTheme } from "@getpaseo/plugin";
import type { AgentRef, TerminalRef, WorkspaceRef } from "@getpaseo/plugin/client";
import { useAgent, useAgents, useSettings, useTerminal, useTerminals, useWorkspace, useWorkspaces } from "@getpaseo/plugin/client";
import { Icon } from "@getpaseo/plugin/client/ui";
import { useQuery } from "@tanstack/react-query";
import { useState, type ReactNode } from "react";
import { Pressable, Text, View } from "react-native";
import { navSettings, runWorkDirsRpc } from "../shared/contracts";
import { HostPip } from "./host-tag";
import { useShownHosts } from "./hosts";
import { AGENT_STATE_LABEL, agentState, capped, compareAgents, compareWorkspaces, ticketsInWorkspace, workspaceTitle, type AgentState, type RunDir, type WorkspaceDir } from "./paseo-model";
import { hasPaseoHooks, TerminalsBoundary, usePaseoNav } from "./paseo-nav";
import { KeyHint } from "./shortcut-runtime";
import { callOn, keyFor, type Source } from "./source";
import { loadIssues } from "./issues-query";
import { updateViewSettings, useViewSettings } from "./view-prefs";
import { allIssuesKey } from "./working";
import { font, heights, iconSize, radii, space, weight } from "./tokens";
import { paletteOf, type Palette } from "./palette";

const WORKSPACES_PER_PROJECT = 5;
const CHILDREN_PER_WORKSPACE = 3;

interface Sizes {
  theme: PluginTheme;
  compact: boolean;
}

function rowStyle({ compact }: Sizes, indent: number, active = false, colors?: Palette) {
  return {
    flexDirection: "row" as const,
    alignItems: "center" as const,
    gap: space[2],
    // The Multica rows' 32 (44 to tap on a phone).
    minHeight: compact ? heights.tap : heights.row,
    paddingLeft: space[3] + indent,
    paddingRight: space[2],
    marginHorizontal: space[2],
    borderRadius: radii.lg,
    backgroundColor: active && colors ? colors.navActive : "transparent",
  };
}

function stateColor(theme: PluginTheme, state: AgentState | "failed" | "attention" | "done"): string {
  const colors = paletteOf(theme);
  if (state === "needs_input") return colors.warning;
  if (state === "error" || state === "failed") return colors.danger;
  if (state === "running") return colors.success;
  if (state === "unread" || state === "attention") return colors.unread;
  return colors.textMuted;
}

// Visible in Paseo's own sidebar by default: not background, not being archived. Whether Paseo's
// "Show background" is on can't be read by plugins, so background workspaces stay hidden.
const visible = (workspace: { background: boolean; archivingAt: string | null }) => !workspace.background && !workspace.archivingAt;

export function PaseoSection({ theme, compact }: Sizes) {
  const colors = paletteOf(theme);
  const nav = usePaseoNav();
  const hosts = useShownHosts();
  const settings = useSettings(navSettings);
  const { settings: view } = useViewSettings();
  if (!nav || !hasPaseoHooks) return null;
  if (settings.status === "ready" && settings.values.showPaseo === false) return null;
  const open = view.paseoOpen;
  return (
    <View>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={open ? "Hide Paseo workspaces" : "Show Paseo workspaces"}
        accessibilityState={{ expanded: open }}
        onPress={() => updateViewSettings((current) => ({ ...current, paseoOpen: !current.paseoOpen }))}
        style={{ flexDirection: "row", alignItems: "center", gap: space[1.5], paddingHorizontal: space[3] + space[2], paddingTop: space[4], paddingBottom: space[1.5] }}
      >
        <Text style={{ color: colors.textMuted, ...font.caption, fontWeight: weight.medium }}>Paseo</Text>
        <Icon name={open ? "ChevronDown" : "ChevronRight"} size={iconSize.xs} color={colors.textMuted} />
        <View style={{ flex: 1 }} />
        <KeyHint action="go.paseo" />
      </Pressable>
      {open ? hosts.shown.map((source) => <HostBlock key={source.hostId} theme={theme} compact={compact} source={source} />) : null}
    </View>
  );
}

type Groups = ReadonlyMap<string, readonly unknown[]>;

function HostBlock({ theme, compact, source }: Sizes & { source: Source }) {
  const colors = paletteOf(theme);
  const hosts = useShownHosts();
  const hostId = source.hostId;
  const projects = useWorkspaces({ hosts: [hostId], where: visible, orderBy: compareWorkspaces, groupBy: (workspace) => ({ key: workspace.project.key, title: workspace.projectDisplayName }) });
  // Collections hand out refs; grouping by workspace with its directory and branch in the group title
  // reads them for every workspace in one subscription, for matching run directories.
  const located = useWorkspaces({ hosts: [hostId], where: visible, groupBy: (workspace) => ({ key: workspace.ref.key, title: JSON.stringify([workspace.directory, workspace.branch]) }) });
  const agents = useAgents({ hosts: [hostId], where: (agent) => !agent.background, orderBy: compareAgents, groupBy: (agent) => agent.workspace.key });
  const runDirs = useQuery({ queryKey: keyFor(source, "workdirs"), queryFn: () => callOn(source, runWorkDirsRpc, {}), staleTime: 60_000 });
  const issues = useQuery({ queryKey: allIssuesKey(source), queryFn: () => loadIssues(source, null), staleTime: 60_000 });
  const dirs: WorkspaceDir[] = located.map((group) => {
    const [directory, branch] = JSON.parse(group.title ?? "[]") as [string, string | null];
    return { key: group.key, directory, branch };
  });
  const keyOf = new Map((issues.data ?? []).map((issue) => [issue.id, issue.identifier]));
  const ticketsFor = (workspaceKey: string): string[] => {
    const workspace = dirs.find((item) => item.key === workspaceKey);
    if (!workspace || !runDirs.data) return [];
    return ticketsInWorkspace(workspace, dirs, runDirs.data as RunDir[]).flatMap((dir) => (keyOf.has(dir.issueId) ? [keyOf.get(dir.issueId)!] : []));
  };
  const agentsBy: Groups = new Map(agents.map((group) => [group.key, group.items]));
  const heading = hosts.multi ? (
    <View style={{ flexDirection: "row", alignItems: "center", gap: space[1.5], paddingLeft: (compact ? 16 : 12) + 12, paddingTop: space[1.5], paddingBottom: space[0.5] }}>
      <HostPip color={hosts.tint(hostId, theme)} size={6} />
      <Text style={{ color: colors.textMuted, ...font.micro }}>{hosts.hostName(hostId)}</Text>
    </View>
  ) : null;
  const body = (terminalsBy: Groups | null, note: ReactNode) => (
    <>
      {projects.length === 0 ? <Muted theme={theme} compact={compact} text={`No workspaces${hosts.multi ? ` on ${hosts.hostName(hostId)}` : ""}`} /> : null}
      {projects.map((group) => (
        <ProjectGroup
          key={group.key}
          theme={theme}
          compact={compact}
          title={group.title ?? ""}
          refs={group.items as readonly WorkspaceRef[]}
          agentsBy={agentsBy}
          terminalsBy={terminalsBy}
          ticketsFor={ticketsFor}
        />
      ))}
      {note}
    </>
  );
  return (
    <View>
      {heading}
      <TerminalsBoundary fallback={body(null, <Muted theme={theme} compact={compact} text={`Terminals aren't listed${hosts.multi ? ` on ${hosts.hostName(hostId)}` : ""}: its Paseo is too old`} />)}>
        <WithTerminals hostId={hostId}>{(terminalsBy) => body(terminalsBy, null)}</WithTerminals>
      </TerminalsBoundary>
    </View>
  );
}

// The host's terminals by workspace. Throws (caught above) on a host without `terminalCollection`.
function WithTerminals({ hostId, children }: { hostId: string; children(terminalsBy: Groups): ReactNode }) {
  const groups = useTerminals({ hosts: [hostId], where: (terminal) => !terminal.isScript, orderBy: ["createdAt", "desc"], groupBy: (terminal) => terminal.workspace.key });
  return <>{children(new Map(groups.map((group) => [group.key, group.items])))}</>;
}

function Muted({ theme, compact, text }: Sizes & { text: string }) {
  return <Text style={{ color: paletteOf(theme).textMuted, ...font.caption, paddingLeft: (compact ? 16 : 12) + 12, paddingVertical: space[1] }}>{text}</Text>;
}

function ProjectGroup({ theme, compact, title, refs, agentsBy, terminalsBy, ticketsFor }: Sizes & { title: string; refs: readonly WorkspaceRef[]; agentsBy: Groups; terminalsBy: Groups | null; ticketsFor(key: string): string[] }) {
  const colors = paletteOf(theme);
  const nav = usePaseoNav();
  const [expanded, setExpanded] = useState(false);
  const project = useWorkspace(refs[0]!, (workspace) => workspace.project);
  const { shown, hidden } = capped(refs, WORKSPACES_PER_PROJECT, expanded);
  return (
    <View>
      <View style={rowStyle({ theme, compact }, 6)}>
        <Icon name="Folder" size={compact ? 16 : 14} color={colors.textMuted} />
        <Text numberOfLines={1} style={{ flex: 1, color: colors.textMuted, ...font.caption, fontWeight: weight.medium }}>
          {title}
        </Text>
        {nav?.openProject && project ? (
          <Pressable accessibilityRole="button" accessibilityLabel={`New workspace in ${title}`} hitSlop={6} onPress={() => nav.openProject?.(project)} style={{ padding: space[0.5] }}>
            <Icon name="Plus" size={compact ? 16 : 14} color={colors.textMuted} />
          </Pressable>
        ) : null}
      </View>
      {shown.map((ref) => (
        <WorkspaceRow key={ref.key} theme={theme} compact={compact} workspace={ref} agents={(agentsBy.get(ref.key) ?? []) as readonly AgentRef[]} terminals={terminalsBy ? ((terminalsBy.get(ref.key) ?? []) as readonly TerminalRef[]) : null} tickets={ticketsFor(ref.key)} />
      ))}
      {hidden > 0 ? (
        <Pressable accessibilityRole="button" accessibilityLabel={`Show all ${refs.length} workspaces in ${title}`} onPress={() => setExpanded(true)} style={rowStyle({ theme, compact }, 24)}>
          <Text style={{ color: colors.textMuted, ...font.caption }}>Show all ({refs.length})</Text>
        </Pressable>
      ) : null}
    </View>
  );
}

function WorkspaceRow({ theme, compact, workspace, agents, terminals, tickets }: Sizes & { workspace: WorkspaceRef; agents: readonly AgentRef[]; terminals: readonly TerminalRef[] | null; tickets: string[] }) {
  const colors = paletteOf(theme);
  const nav = usePaseoNav();
  const item = useWorkspace(workspace, (snapshot) => ({ title: workspaceTitle(snapshot), indicator: snapshot.indicator, label: snapshot.indicatorLabel }));
  if (!item || !nav) return null;
  const active = nav.active.workspace === workspace.key;
  const kids = [...agents.map((ref) => ({ kind: "agent" as const, ref })), ...(terminals ?? []).map((ref) => ({ kind: "terminal" as const, ref }))];
  const { shown, hidden } = capped(kids, CHILDREN_PER_WORKSPACE * 2, false);
  return (
    <View>
      {/* The terminal button sits beside the row, not inside it: a nested press would open the workspace too. */}
      <View style={{ ...rowStyle({ theme, compact }, 0, active, colors), paddingLeft: 0, gap: 0 }}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={`Workspace ${item.title}${item.label ? `, ${item.label}` : ""}`}
          accessibilityState={{ selected: active, disabled: !nav.openWorkspace }}
          disabled={!nav.openWorkspace}
          onPress={() => nav.openWorkspace?.(workspace)}
          style={{ ...rowStyle({ theme, compact }, 18), flex: 1, marginHorizontal: 0, paddingRight: space[1.5] }}
        >
          <View style={{ width: 8, height: 8, borderRadius: radii.sm, backgroundColor: stateColor(theme, item.indicator === "needs_input" ? "needs_input" : item.indicator) }} />
          <Text numberOfLines={1} style={{ flex: 1, color: colors.text, ...font.body, fontWeight: active ? weight.medium : weight.regular }}>
            {item.title}
          </Text>
          {tickets.slice(0, 1).map((key) => (
            <Text key={key} accessibilityLabel={`Ticket ${key} works here`} style={{ color: colors.textMuted, ...font.micro, borderWidth: 1, borderColor: colors.border, borderRadius: radii.sm, paddingHorizontal: space[1] }}>
              {key}
            </Text>
          ))}
          {tickets.length > 1 ? <Text accessibilityLabel={`${tickets.length - 1} more tickets work here`} style={{ color: colors.textMuted, ...font.micro }}>+{tickets.length - 1}</Text> : null}
        </Pressable>
        <Pressable accessibilityRole="button" accessibilityLabel={`New terminal in ${item.title}`} hitSlop={6} onPress={() => void nav.newTerminal({ workspace })} style={{ padding: space[0.5] }}>
          <Icon name="SquareTerminal" size={compact ? 16 : 14} color={colors.textMuted} />
        </Pressable>
      </View>
      {shown.map((kid) => (kid.kind === "agent" ? <AgentRow key={kid.ref.key} theme={theme} compact={compact} agent={kid.ref} /> : <TerminalRow key={kid.ref.key} theme={theme} compact={compact} terminal={kid.ref} />))}
      {hidden > 0 ? (
        <Pressable accessibilityRole="button" accessibilityLabel={`${hidden} more in ${item.title}`} disabled={!nav.openWorkspace} onPress={() => nav.openWorkspace?.(workspace)} style={rowStyle({ theme, compact }, 36)}>
          <Text style={{ color: colors.textMuted, ...font.caption }}>{hidden} more</Text>
        </Pressable>
      ) : null}
    </View>
  );
}

function AgentRow({ theme, compact, agent }: Sizes & { agent: AgentRef }) {
  const colors = paletteOf(theme);
  const nav = usePaseoNav();
  const item = useAgent(agent, (snapshot) => ({ title: snapshot.title?.trim() || snapshot.provider, state: agentState(snapshot) }));
  if (!item || !nav) return null;
  const active = nav.active.agent === agent.key;
  const label = AGENT_STATE_LABEL[item.state];
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`Agent ${item.title}, ${label}`}
      accessibilityState={{ selected: active, disabled: !nav.openAgent }}
      disabled={!nav.openAgent}
      onPress={() => nav.openAgent?.(agent)}
      style={rowStyle({ theme, compact }, 36, active, colors)}
    >
      <Icon name="Bot" size={compact ? 15 : 13} color={colors.textMuted} />
      <Text numberOfLines={1} style={{ flex: 1, color: colors.text, ...font.label }}>
        {item.title}
      </Text>
      <Text style={{ color: item.state === "needs_input" ? paletteOf(theme).warningText : stateColor(theme, item.state), ...font.micro, fontWeight: item.state === "idle" ? weight.regular : weight.semibold }}>{label}</Text>
    </Pressable>
  );
}

function TerminalRow({ theme, compact, terminal }: Sizes & { terminal: TerminalRef }) {
  const colors = paletteOf(theme);
  const nav = usePaseoNav();
  const title = useTerminal(terminal, (snapshot) => snapshot.title);
  if (title === null || !nav) return null;
  return (
    <Pressable accessibilityRole="button" accessibilityLabel={`Terminal ${title}`} onPress={() => nav.openTerminal(terminal)} style={rowStyle({ theme, compact }, 36)}>
      <Icon name="SquareTerminal" size={compact ? 15 : 13} color={colors.textMuted} />
      <Text numberOfLines={1} style={{ flex: 1, color: colors.text, ...font.label }}>
        {title}
      </Text>
    </Pressable>
  );
}
