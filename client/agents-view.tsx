import { useProgressiveWindow } from "./progressive";
import { countRender } from "./perf";
import type { PluginTheme } from "@getpaseo/plugin";
import { memo, useCallback, useRef } from "react";
import { Pressable, Text, View } from "react-native";
import type { AgentSummary, Run } from "../shared/contracts";
import { formatTime } from "./format";
import { runLabel } from "./run-label";
import { font, radii, space, weight } from "./tokens";
import { paletteOf } from "./palette";

interface AgentsViewProps {
  theme: PluginTheme;
  agents: AgentSummary[];
  onOpenIssue(id: string): void;
  onOpenChat(id: string): void;
}

// A run on a ticket opens it; a chat turn (issue #157) opens its chat in the panel or the sheet.
function RunRow({ theme, run, onOpenIssue, onOpenChat }: { theme: PluginTheme; run: Run; onOpenIssue(id: string): void; onOpenChat(id: string): void }) {
  const colors = paletteOf(theme);
  const label = runLabel(run);
  const meta = [run.status, run.startedAt ? formatTime(run.startedAt) : null].filter(Boolean).join(" · ");
  const opens = Boolean(run.chat || run.issueId);
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`${label}, ${meta}`}
      disabled={!opens}
      onPress={() => (run.chat ? onOpenChat(run.chat.id) : run.issueId && onOpenIssue(run.issueId))}
      style={{ paddingVertical: space[1] }}
    >
      <Text numberOfLines={1} style={{ ...font.body, color: opens ? colors.link : colors.text }}>
        {label}
      </Text>
      <Text style={{ color: colors.textMuted, ...font.caption }}>{meta}</Text>
    </Pressable>
  );
}

// A card draws again only when its agent changes (performance round 3: every event redrew them all).
const AgentCard = memo(AgentCardBody);

function AgentCardBody({ theme, agent, onOpenIssue, onOpenChat }: { theme: PluginTheme; agent: AgentSummary; onOpenIssue(id: string): void; onOpenChat(id: string): void }) {
  countRender("AgentCard");
  const colors = paletteOf(theme);
  const state = agent.waiting ? "waiting on you" : agent.working ? `working (${agent.activeRuns.length})` : "idle";
  return (
    <View style={{ padding: space[2.5], borderRadius: radii.lg, borderWidth: 1, borderColor: agent.waiting ? colors.warning : colors.border, backgroundColor: colors.surface, gap: space[1] }}>
      <View style={{ flexDirection: "row", alignItems: "center", gap: space[2] }}>
        <Text style={{ ...font.body, flex: 1, color: colors.text, fontWeight: weight.semibold }}>{agent.name}</Text>
        {!agent.runtimeOnline && <Text style={{ color: colors.danger, ...font.caption }}>offline</Text>}
        <Text style={{ color: agent.waiting ? colors.warningText : agent.working ? colors.success : colors.textMuted, ...font.caption, fontWeight: agent.waiting ? weight.semibold : weight.regular }}>{state}</Text>
      </View>
      {agent.activeRuns.map((run) => (
        <RunRow key={run.id} theme={theme} run={run} onOpenIssue={onOpenIssue} onOpenChat={onOpenChat} />
      ))}
      {!agent.working && agent.lastRun && (
        <>
          <Text style={{ color: colors.textMuted, ...font.caption }}>Last run</Text>
          <RunRow theme={theme} run={agent.lastRun} onOpenIssue={onOpenIssue} onOpenChat={onOpenChat} />
        </>
      )}
      {!agent.working && !agent.lastRun && <Text style={{ color: colors.textMuted, ...font.caption }}>No runs yet.</Text>}
    </View>
  );
}

// Busy agents first (waiting on you, then working), then online ones, then by name. A local
// connection's rows (one per provider and model) are grouped under their provider, in the order the
// server gives (the assignee picker's).
export function AgentsView({ theme, agents, onOpenIssue: givenOpen, onOpenChat: givenChat }: AgentsViewProps) {
  const colors = paletteOf(theme);
  const openRef = useRef({ issue: givenOpen, chat: givenChat });
  openRef.current = { issue: givenOpen, chat: givenChat };
  const onOpenIssue = useCallback((id: string) => openRef.current.issue(id), []);
  const onOpenChat = useCallback((id: string) => openRef.current.chat(id), []);
  const busy = (agent: AgentSummary) => (agent.waiting ? 2 : agent.working ? 1 : 0);
  const grouped = agents.some((agent) => agent.group);
  const sorted = grouped ? agents : [...agents].sort((a, b) => busy(b) - busy(a) || Number(b.runtimeOnline) - Number(a.runtimeOnline) || a.name.localeCompare(b.name));
  // Dozens of agents draw the top of the list first and the rest while idle (client/progressive.ts).
  const shown = useProgressiveWindow(
    sorted.map((agent) => agent.id),
    grouped ? "all" : "start",
    "agents",
  );
  if (grouped) {
    const groups = [...new Set(agents.map((agent) => agent.group ?? agent.name))];
    return (
      <View style={{ gap: space[3] }}>
        {groups.map((group) => (
          <View key={group} style={{ gap: space[2] }}>
            <Text accessibilityRole="header" style={{ color: colors.textMuted, ...font.caption, fontWeight: weight.semibold }}>
              {group}
            </Text>
            {agents
              .filter((agent) => (agent.group ?? agent.name) === group)
              .map((agent) => (
                <AgentCard key={agent.id} theme={theme} agent={agent} onOpenIssue={onOpenIssue} onOpenChat={onOpenChat} />
              ))}
          </View>
        ))}
      </View>
    );
  }
  return (
    <View style={{ gap: space[2] }}>
      {sorted.slice(shown.first, shown.last + 1).map((agent) => (
        <AgentCard key={agent.id} theme={theme} agent={agent} onOpenIssue={onOpenIssue} onOpenChat={onOpenChat} />
      ))}
    </View>
  );
}
