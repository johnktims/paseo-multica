import type { PluginTheme } from "@getpaseo/plugin";
import { Pressable, Text, View } from "react-native";
import type { AgentSummary, Run } from "../shared/contracts";
import { formatTime } from "./format";

interface AgentsViewProps {
  theme: PluginTheme;
  agents: AgentSummary[];
  onOpenIssue(id: string): void;
}

function RunRow({ theme, run, onOpenIssue }: { theme: PluginTheme; run: Run; onOpenIssue(id: string): void }) {
  const { colors } = theme;
  const label = `${run.issueIdentifier ?? "No issue"}${run.issueTitle ? ` ${run.issueTitle}` : ""}`;
  const meta = [run.status, run.startedAt ? formatTime(run.startedAt) : null].filter(Boolean).join(" · ");
  return (
    <Pressable
      accessibilityRole="button"
      disabled={!run.issueId}
      onPress={() => run.issueId && onOpenIssue(run.issueId)}
      style={{ paddingVertical: 4 }}
    >
      <Text numberOfLines={1} style={{ color: run.issueId ? colors.accent : colors.foreground }}>
        {label}
      </Text>
      <Text style={{ color: colors.foregroundMuted, fontSize: 12 }}>{meta}</Text>
    </Pressable>
  );
}

function AgentCard({ theme, agent, onOpenIssue }: { theme: PluginTheme; agent: AgentSummary; onOpenIssue(id: string): void }) {
  const { colors } = theme;
  const state = agent.waiting ? "waiting on you" : agent.working ? `working (${agent.activeRuns.length})` : "idle";
  return (
    <View style={{ padding: 10, borderRadius: 8, borderWidth: 1, borderColor: agent.waiting ? colors.statusWarning : colors.border, backgroundColor: colors.surface1, gap: 4 }}>
      <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
        <Text style={{ flex: 1, color: colors.foreground, fontWeight: "600" }}>{agent.name}</Text>
        {!agent.runtimeOnline && <Text style={{ color: colors.statusDanger, fontSize: 12 }}>offline</Text>}
        <Text style={{ color: agent.waiting ? colors.statusWarning : agent.working ? colors.statusSuccess : colors.foregroundMuted, fontSize: 12, fontWeight: agent.waiting ? "600" : "400" }}>{state}</Text>
      </View>
      {agent.activeRuns.map((run) => (
        <RunRow key={run.id} theme={theme} run={run} onOpenIssue={onOpenIssue} />
      ))}
      {!agent.working && agent.lastRun && (
        <>
          <Text style={{ color: colors.foregroundMuted, fontSize: 12 }}>Last run</Text>
          <RunRow theme={theme} run={agent.lastRun} onOpenIssue={onOpenIssue} />
        </>
      )}
      {!agent.working && !agent.lastRun && <Text style={{ color: colors.foregroundMuted, fontSize: 12 }}>No runs yet.</Text>}
    </View>
  );
}

// Busy agents first (waiting on you, then working), then online ones, then by name. A local
// connection's rows (one per provider and model) are grouped under their provider, in the order the
// server gives (the assignee picker's).
export function AgentsView({ theme, agents, onOpenIssue }: AgentsViewProps) {
  const { colors } = theme;
  const busy = (agent: AgentSummary) => (agent.waiting ? 2 : agent.working ? 1 : 0);
  const grouped = agents.some((agent) => agent.group);
  if (grouped) {
    const groups = [...new Set(agents.map((agent) => agent.group ?? agent.name))];
    return (
      <View style={{ gap: 12 }}>
        {groups.map((group) => (
          <View key={group} style={{ gap: 8 }}>
            <Text accessibilityRole="header" style={{ color: colors.foregroundMuted, fontSize: 12, fontWeight: "600" }}>
              {group}
            </Text>
            {agents
              .filter((agent) => (agent.group ?? agent.name) === group)
              .map((agent) => (
                <AgentCard key={agent.id} theme={theme} agent={agent} onOpenIssue={onOpenIssue} />
              ))}
          </View>
        ))}
      </View>
    );
  }
  const sorted = [...agents].sort((a, b) => busy(b) - busy(a) || Number(b.runtimeOnline) - Number(a.runtimeOnline) || a.name.localeCompare(b.name));
  return (
    <View style={{ gap: 8 }}>
      {sorted.map((agent) => (
        <AgentCard key={agent.id} theme={theme} agent={agent} onOpenIssue={onOpenIssue} />
      ))}
    </View>
  );
}
