import type { PluginTheme } from "@getpaseo/plugin";
import { useRpc, useKey } from "./source";
import { useToast } from "@getpaseo/plugin/client/ui";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Pressable, Text, View } from "react-native";
import { setStatusRpc, statusesRpc } from "../shared/contracts";
import { orderStatuses } from "./statuses";

interface StatusOptionsProps {
  theme: PluginTheme;
  issueId: string;
  currentKey: string;
  projectId: string | null;
  onDone(): void;
}

export function StatusOptions({ theme, issueId, currentKey, projectId, onDone }: StatusOptionsProps) {
  const qk = useKey();
  const { colors } = theme;
  const listStatuses = useRpc(statusesRpc);
  const setStatus = useRpc(setStatusRpc);
  const queryClient = useQueryClient();
  const toast = useToast();
  const statuses = useQuery({
    queryKey: qk("statuses", projectId),
    queryFn: () => listStatuses({ projectId }),
    staleTime: 5 * 60_000,
  });
  const mutation = useMutation({
    mutationFn: (status: string) => setStatus({ issueId, status }),
    onSuccess: () => {
      onDone();
      void queryClient.invalidateQueries({ queryKey: qk() });
    },
    onError: (failure: Error) => toast.error(`Couldn't change the status: ${failure.message}`),
  });

  return (
    <View style={{ gap: 8 }}>
      <Text style={{ color: colors.foregroundMuted, fontSize: 12 }}>Moving a ticket out of Backlog can start its assigned agent.</Text>
      {statuses.error && <Text style={{ color: colors.statusDanger }}>{statuses.error.message}</Text>}
      <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 6 }}>
        {orderStatuses(statuses.data ?? []).map((status) => {
          const current = status.key === currentKey;
          return (
            <Pressable
              key={status.key}
              accessibilityRole="button"
              accessibilityLabel={`Set status ${status.name}`}
              accessibilityState={{ selected: current, disabled: mutation.isPending || current }}
              disabled={mutation.isPending || current}
              onPress={() => mutation.mutate(status.key)}
              style={{
                paddingHorizontal: 10,
                paddingVertical: 6,
                borderRadius: 999,
                borderWidth: 1,
                borderColor: current ? colors.accent : colors.border,
                backgroundColor: current ? colors.surface2 : colors.surface1,
              }}
            >
              <Text style={{ color: colors.foreground }}>{status.name}</Text>
            </Pressable>
          );
        })}
      </View>
      {mutation.isPending && <Text style={{ color: colors.foregroundMuted, fontSize: 12 }}>Saving…</Text>}
    </View>
  );
}
