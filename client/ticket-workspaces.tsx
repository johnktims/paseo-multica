// "Open workspace" and "Open terminal here" on a ticket (issue #63), for Paseo workspaces that
// already exist: the one containing the ticket's run directory on the ticket's host (the server
// checks the directory and that the run ran on this host), and any on a linked PR's head branch.
// The terminal opens in that workspace, in the run directory or the workspace's own. Without a
// match there is nothing to show; the plugin never creates a workspace.
import { useIsLocal } from "./local";
import type { PluginTheme } from "@getpaseo/plugin";
import type { WorkspaceRef } from "@getpaseo/plugin/client";
import { useRpc, useWorkspaces } from "@getpaseo/plugin/client";
import { Icon } from "@getpaseo/plugin/client/ui";
import { useQuery } from "@tanstack/react-query";
import { Pressable, Text, View } from "react-native";
import { ticketPrsRpc, ticketWorkDirRpc } from "../shared/contracts";
import { HostTag } from "./host-tag";
import { useShownHosts } from "./hosts";
import { workspaceForDir, workspacesOnBranches, workspaceTitle, type WorkspaceDir } from "./paseo-model";
import { hasPaseoHooks, usePaseoNav } from "./paseo-nav";
import { useKey, useSource } from "./source";
import { font, heights, iconSize, radii, space, weight } from "./tokens";
import { paletteOf } from "./palette";

interface Match {
  ref: WorkspaceRef;
  title: string;
  // The run directory to open the terminal in; null: the workspace's own directory.
  cwd: string | null;
  why: "run" | "branch";
}

export function TicketWorkspaces(props: { theme: PluginTheme; compact: boolean; issueId: string; identifier: string }) {
  const nav = usePaseoNav();
  if (!nav || !hasPaseoHooks) return null;
  return <Links {...props} />;
}

function Links({ theme, compact, issueId, identifier }: { theme: PluginTheme; compact: boolean; issueId: string; identifier: string }) {
  const colors = paletteOf(theme);
  const source = useSource();
  const hosts = useShownHosts();
  const qk = useKey();
  const getDir = useRpc(ticketWorkDirRpc);
  const getPrs = useRpc(ticketPrsRpc);
  const dir = useQuery({ queryKey: qk("workdir", issueId), queryFn: () => getDir({ issueId }), staleTime: 30_000 });
  // The same query the ticket's PR list makes, so this costs nothing more.
  const prs = useQuery({ queryKey: qk("ticket-prs", issueId), queryFn: () => getPrs({ issueId }), staleTime: 60_000 });
  const hostIds = hosts.shown.map((item) => item.hostId);
  if (!hostIds.includes(source.hostId)) hostIds.push(source.hostId);
  // Every visible workspace's host, directory and branch, read in one subscription (see paseo-section.tsx).
  const located = useWorkspaces({
    hosts: hostIds,
    where: (workspace) => !workspace.archivingAt,
    groupBy: (workspace) => ({ key: workspace.ref.key, title: JSON.stringify([workspace.hostId, workspace.ref.id, workspace.directory, workspace.branch, workspaceTitle(workspace)]) }),
  });
  const all = located.map((group) => {
    const [hostId, id, directory, branch, title] = JSON.parse(group.title ?? "[]") as [string, string, string, string | null, string];
    return { key: group.key, hostId, id, directory, branch, title };
  });
  const byKey = new Map(all.map((item) => [item.key, item]));
  const matches: Match[] = [];
  // Rebuilt from the group: Paseo's navigation and `usePaseo()` read a ref's host and id.
  const refOf = (item: WorkspaceDir & { hostId: string; id: string }): WorkspaceRef => ({ kind: "workspace", key: item.key, hostId: item.hostId, id: item.id });
  if (dir.data?.path) {
    // The run directory is on the ticket's host: only that host's workspaces contain it.
    const found = workspaceForDir(all.filter((item) => item.hostId === source.hostId), [dir.data.path, dir.data.rawPath]);
    if (found) matches.push({ ref: refOf(found), title: found.title, cwd: dir.data.path, why: "run" });
  }
  for (const found of workspacesOnBranches(all, (prs.data ?? []).map((pr) => pr.headBranch))) {
    const item = byKey.get(found.key)!;
    if (!matches.some((match) => match.ref.key === found.key)) matches.push({ ref: refOf(item), title: item.title, cwd: null, why: "branch" });
  }
  if (matches.length === 0) return null;
  return (
    <View style={{ gap: space[1.5] }}>
      <Text style={{ ...font.body, color: colors.text, fontWeight: weight.semibold }}>Paseo</Text>
      {matches.map((match) => (
        <MatchRow key={match.ref.key} theme={theme} compact={compact} match={match} identifier={identifier} tag={hosts.multi || match.ref.hostId !== source.hostId ? match.ref.hostId : null} />
      ))}
    </View>
  );
}

function MatchRow({ theme, compact, match, identifier, tag }: { theme: PluginTheme; compact: boolean; match: Match; identifier: string; tag: string | null }) {
  const colors = paletteOf(theme);
  const nav = usePaseoNav();
  const hosts = useShownHosts();
  // On a local connection the ticket is the workspace, not a run that happened to work in it.
  const local = useIsLocal();
  if (!nav) return null;
  const name = match.title;
  const button = (label: string, icon: string, a11y: string, onPress: () => void) => (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={a11y}
      onPress={onPress}
      style={({ pressed }) => ({ flexDirection: "row", alignItems: "center", gap: space[1.5], height: compact ? heights.tap : heights.button, paddingHorizontal: space[2.5], borderRadius: radii.md, borderWidth: 1, borderColor: colors.border, backgroundColor: pressed ? colors.pressed : colors.page })}
    >
      <Icon name={icon} size={iconSize.sm} color={colors.text} />
      <Text style={{ color: colors.text, ...font.label, fontWeight: weight.medium }}>{label}</Text>
    </Pressable>
  );
  return (
    <View style={{ padding: space[2.5], borderRadius: radii.lg, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.surface, gap: space[2] }}>
      <View style={{ flexDirection: "row", alignItems: "center", gap: space[2] }}>
        <Icon name="Layers" size={iconSize.sm} color={colors.textMuted} />
        <Text numberOfLines={1} style={{ flex: 1, color: colors.text, ...font.label }}>
          {name}
        </Text>
        {tag ? <HostTag theme={theme} label={hosts.label(tag)} hostId={tag} /> : null}
      </View>
      <Text numberOfLines={2} style={{ color: colors.textMuted, ...font.caption }}>
        {match.why === "run" ? `${local ? "This ticket's workspace" : "The agent's run directory"}${match.cwd ? `: ${match.cwd}` : ""}` : "On the pull request's branch"}
      </Text>
      <View style={{ flexDirection: "row", flexWrap: "wrap", gap: space[2] }}>
        {nav.openWorkspace ? button("Open workspace", "Layers", `Open workspace ${name}`, () => nav.openWorkspace?.(match.ref)) : null}
        {button(match.why === "run" ? "Open terminal here" : "Open terminal", "SquareTerminal", match.why === "run" ? `Open terminal in ${identifier}'s run directory` : `Open terminal in ${name}`, () =>
          void nav.newTerminal({ workspace: match.ref, ...(match.cwd ? { cwd: match.cwd } : {}), name: identifier }),
        )}
      </View>
    </View>
  );
}
