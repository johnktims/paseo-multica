import type { PluginTheme } from "@getpaseo/plugin";
import { useRpc, useKey } from "./source";
import { useToast } from "@getpaseo/plugin/client/ui";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Pressable, Text, View } from "react-native";
import { assignRpc, type AgentChoice } from "../shared/contracts";
import { useIsLocal } from "./local";
import { useUpdateViewPrefs } from "./view-prefs";
import { font, radii, space, weight } from "./tokens";
import { paletteOf } from "./palette";

// Choices in their provider's group (local connections list each model; Multica's agents have no
// group), in the order given.
export function groupChoices<T extends AgentChoice>(agents: readonly T[]): { group: string | null; items: T[] }[] {
  const groups: { group: string | null; items: T[] }[] = [];
  for (const agent of agents) {
    const group = agent.group ?? null;
    const last = groups.at(-1);
    if (last && last.group === group) last.items.push(agent);
    else groups.push({ group, items: [agent] });
  }
  return groups;
}

// "Claude · Opus" where the choice is a model of a provider, else the agent's name.
export function choiceLabel(agent: AgentChoice): string {
  return agent.group ? `${agent.group} · ${agent.name}` : agent.name;
}

interface AssigneeOptionsProps {
  theme: PluginTheme;
  issueId: string;
  statusCategory: string;
  assigneeId: string | null;
  agents: AgentChoice[];
  onDone(): void;
}

export function AssigneeOptions({ theme, issueId, statusCategory, assigneeId, agents, onDone }: AssigneeOptionsProps) {
  const qk = useKey();
  const colors = paletteOf(theme);
  const assign = useRpc(assignRpc);
  const queryClient = useQueryClient();
  const toast = useToast();
  const local = useIsLocal();
  const updateViewPrefs = useUpdateViewPrefs();
  const mutation = useMutation({
    mutationFn: (agentId: string | null) => assign({ issueId, agentId }),
    onSuccess: (_result, agentId) => {
      // The agent and model picked last are the next new ticket's assignee (local connections).
      if (local && agentId) updateViewPrefs({ quickCreateAgentId: agentId });
      onDone();
      void queryClient.invalidateQueries({ queryKey: qk() });
    },
    onError: (failure: Error) => toast.error(`Couldn't change the assignee: ${failure.message}`),
  });

  function Option({ label, agentId, a11y }: { label: string; agentId: string | null; a11y?: string }) {
    const current = agentId === assigneeId;
    return (
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={a11y ?? label}
        accessibilityState={{ selected: current, disabled: mutation.isPending }}
        disabled={mutation.isPending || current}
        onPress={() => mutation.mutate(agentId)}
        style={{
          paddingHorizontal: space[2.5],
          paddingVertical: space[1.5],
          borderRadius: radii.full,
          borderWidth: 1,
          borderColor: current ? colors.selectedBorder : colors.border,
          backgroundColor: current ? colors.selected : colors.surface,
        }}
      >
        <Text style={{ ...font.body, color: colors.text }}>{label}</Text>
      </Pressable>
    );
  }

  return (
    <View style={{ gap: space[2] }}>
      <Text style={{ color: colors.textMuted, ...font.caption }}>
        {statusCategory === "backlog"
          ? "This ticket is in Backlog, so the agent starts when it leaves Backlog."
          : local
            ? "A new agent starts in this ticket's workspace as soon as you pick it."
            : "The agent starts working as soon as you assign it."}
      </Text>
      {groupChoices(agents).map(({ group, items }) => (
        <View key={group ?? ""} style={{ gap: space[1] }}>
          {group && <Text style={{ color: colors.textMuted, ...font.caption, fontWeight: weight.semibold }}>{group}</Text>}
          <View style={{ flexDirection: "row", flexWrap: "wrap", gap: space[1.5] }}>
            {items.map((agent) => (
              <Option key={agent.id} label={agent.name} a11y={choiceLabel(agent)} agentId={agent.id} />
            ))}
          </View>
        </View>
      ))}
      {assigneeId && (
        <View style={{ flexDirection: "row" }}>
          <Option label="Unassign" agentId={null} />
        </View>
      )}
      {mutation.isPending && <Text style={{ color: colors.textMuted, ...font.caption }}>Saving…</Text>}
    </View>
  );
}
