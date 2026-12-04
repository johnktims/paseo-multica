import type { PluginTheme } from "@getpaseo/plugin";
import { useRpc } from "@getpaseo/plugin/client";
import { useToast } from "@getpaseo/plugin/client/ui";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { Pressable, Text, View } from "react-native";
import { assignRpc } from "../shared/contracts";

interface AssigneePickerProps {
  theme: PluginTheme;
  issueId: string;
  statusCategory: string;
  assigneeId: string | null;
  assigneeName: string | null;
  agents: { id: string; name: string }[];
}

export function AssigneePicker({ theme, issueId, statusCategory, assigneeId, assigneeName, agents }: AssigneePickerProps) {
  const { colors } = theme;
  const assign = useRpc(assignRpc);
  const queryClient = useQueryClient();
  const toast = useToast();
  const [open, setOpen] = useState(false);
  const mutation = useMutation({
    mutationFn: (agentId: string | null) => assign({ issueId, agentId }),
    onSuccess: () => {
      setOpen(false);
      void queryClient.invalidateQueries({ queryKey: ["multica"] });
    },
    onError: (failure: Error) => toast.error(`Assign failed: ${failure.message}`),
  });

  function Option({ label, agentId }: { label: string; agentId: string | null }) {
    const current = agentId === assigneeId;
    return (
      <Pressable
        accessibilityRole="button"
        accessibilityState={{ selected: current, disabled: mutation.isPending }}
        disabled={mutation.isPending || current}
        onPress={() => mutation.mutate(agentId)}
        style={{
          paddingHorizontal: 10,
          paddingVertical: 6,
          borderRadius: 999,
          borderWidth: 1,
          borderColor: current ? colors.accent : colors.border,
          backgroundColor: current ? colors.surface2 : colors.surface1,
        }}
      >
        <Text style={{ color: colors.foreground }}>{label}</Text>
      </Pressable>
    );
  }

  return (
    <View style={{ gap: 8 }}>
      <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
        <Text style={{ color: colors.foregroundMuted }}>Assignee</Text>
        <Text style={{ flex: 1, color: colors.foreground }}>{assigneeName ?? "Unassigned"}</Text>
        <Pressable accessibilityRole="button" accessibilityLabel="Change assignee" onPress={() => setOpen(!open)}>
          <Text style={{ color: colors.accent }}>{mutation.isPending ? "Assigning..." : open ? "Close" : "Assign"}</Text>
        </Pressable>
      </View>
      {open && (
        <>
          <Text style={{ color: colors.foregroundMuted, fontSize: 12 }}>
            {statusCategory === "backlog"
              ? "This ticket is in Backlog, so the agent starts when it leaves Backlog."
              : "The agent starts working as soon as you assign it."}
          </Text>
          <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 6 }}>
            {agents.map((agent) => (
              <Option key={agent.id} label={agent.name} agentId={agent.id} />
            ))}
            {assigneeId && <Option label="Unassign" agentId={null} />}
          </View>
        </>
      )}
    </View>
  );
}
