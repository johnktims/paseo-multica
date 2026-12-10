import type { PluginTheme } from "@getpaseo/plugin";
import { useRpc, useKey } from "./source";
import { useToast } from "@getpaseo/plugin/client/ui";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Pressable, Text, View } from "react-native";
import { setStatusRpc, statusesRpc } from "../shared/contracts";
import { orderStatuses } from "./statuses";
import { useIsLocal } from "./local";
import { font, radii, space } from "./tokens";
import { paletteOf } from "./palette";

interface StatusOptionsProps {
  theme: PluginTheme;
  issueId: string;
  currentKey: string;
  projectId: string | null;
  onDone(): void;
}

export function StatusOptions({ theme, issueId, currentKey, projectId, onDone }: StatusOptionsProps) {
  const qk = useKey();
  const colors = paletteOf(theme);
  const listStatuses = useRpc(statusesRpc);
  const setStatus = useRpc(setStatusRpc);
  const queryClient = useQueryClient();
  const toast = useToast();
  // A local ticket's status follows its agent unless set by hand; "Automatic" goes back to that.
  const local = useIsLocal();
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
    <View style={{ gap: space[2] }}>
      <Text style={{ color: colors.textMuted, ...font.caption }}>
        {local ? "Set by hand, the status stays until you pick Automatic, which follows the agent again." : "Moving a ticket out of Backlog can start its assigned agent."}
      </Text>
      {statuses.error && <Text style={{ ...font.body, color: colors.danger }}>{statuses.error.message}</Text>}
      <View style={{ flexDirection: "row", flexWrap: "wrap", gap: space[1.5] }}>
        {local && (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Set status Automatic"
            disabled={mutation.isPending}
            onPress={() => mutation.mutate("auto")}
            style={{ paddingHorizontal: space[2.5], paddingVertical: space[1.5], borderRadius: radii.full, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.surface }}
          >
            <Text style={{ ...font.body, color: colors.text }}>Automatic</Text>
          </Pressable>
        )}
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
                paddingHorizontal: space[2.5],
                paddingVertical: space[1.5],
                borderRadius: radii.full,
                borderWidth: 1,
                borderColor: current ? colors.selectedBorder : colors.border,
                backgroundColor: current ? colors.selected : colors.surface,
              }}
            >
              <Text style={{ ...font.body, color: colors.text }}>{status.name}</Text>
            </Pressable>
          );
        })}
      </View>
      {mutation.isPending && <Text style={{ color: colors.textMuted, ...font.caption }}>Saving…</Text>}
    </View>
  );
}
