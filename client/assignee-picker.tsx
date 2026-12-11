import type { PluginTheme } from "@getpaseo/plugin";
import { useRpc, useKey } from "./source";
import { useToast } from "@getpaseo/plugin/client/ui";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Pressable, Text, View } from "react-native";
import { assignRpc, type AgentChoice } from "../shared/contracts";
import { useIsLocal } from "./local";
import { useChoiceFocus } from "./choice-focus";
import { useCompactKeys } from "./shortcut-runtime";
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
  // Esc: close the choices and give focus back to what opened them (issue #153).
  onClose?(): void;
}

// The agent chips, then Unassign. With a keyboard they take focus on the current assignee: arrows
// move, Enter picks, Esc closes (choice-focus.tsx).
export function AssigneeOptions({ theme, issueId, statusCategory, assigneeId, agents, onDone, onClose }: AssigneeOptionsProps) {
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

  const groups = groupChoices(agents);
  // Every choice in the order drawn, for the keys: the agents, then Unassign.
  const ids: (string | null)[] = [...groups.flatMap(({ items }) => items.map((agent) => agent.id)), ...(assigneeId ? [null] : [])];
  const focus = useChoiceFocus({ count: ids.length, current: ids.indexOf(assigneeId), enabled: !useCompactKeys(), onClose: onClose ?? onDone });

  // Not a component: a nested component type would remount the chips (and lose focus) on each render.
  function option({ label, agentId, a11y }: { label: string; agentId: string | null; a11y?: string }) {
    const current = agentId === assigneeId;
    const index = ids.indexOf(agentId);
    const focused = focus.focused === index;
    return (
      <Pressable
        key={agentId ?? "unassign"}
        {...focus.item(index)}
        accessibilityRole="button"
        accessibilityLabel={a11y ?? label}
        accessibilityState={{ selected: current, disabled: mutation.isPending }}
        disabled={mutation.isPending}
        // The current assignee is a choice too, so focus can start on it; picking it just closes.
        onPress={() => (current ? onDone() : mutation.mutate(agentId))}
        style={{
          paddingHorizontal: space[2.5],
          paddingVertical: space[1.5],
          borderRadius: radii.full,
          borderWidth: 1,
          borderColor: current || focused ? colors.selectedBorder : colors.border,
          backgroundColor: current ? colors.selected : focused ? colors.hover : colors.surface,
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
      <View accessibilityRole="menu" accessibilityLabel="Assignees" {...focus.container} style={{ gap: space[2] }}>
      {groups.map(({ group, items }) => (
        <View key={group ?? ""} style={{ gap: space[1] }}>
          {group && <Text style={{ color: colors.textMuted, ...font.caption, fontWeight: weight.semibold }}>{group}</Text>}
          <View style={{ flexDirection: "row", flexWrap: "wrap", gap: space[1.5] }}>
            {items.map((agent) => option({ label: agent.name, a11y: choiceLabel(agent), agentId: agent.id }))}
          </View>
        </View>
      ))}
      {assigneeId && (
        <View style={{ flexDirection: "row" }}>
          {option({ label: "Unassign", agentId: null })}
        </View>
      )}
      </View>
      {mutation.isPending && <Text style={{ color: colors.textMuted, ...font.caption }}>Saving…</Text>}
    </View>
  );
}
