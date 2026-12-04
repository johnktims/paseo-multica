import type { PluginTheme } from "@getpaseo/plugin";
import { useRpc } from "@getpaseo/plugin/client";
import { useToast } from "@getpaseo/plugin/client/ui";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { Pressable, Text, View } from "react-native";
import { setStatusRpc, statusesRpc } from "../shared/contracts";
import { ValueDropdown } from "./value-dropdown";
import { orderStatuses } from "./statuses";

interface StatusPickerProps {
  theme: PluginTheme;
  issueId: string;
  label: string;
  currentKey: string;
  projectId: string | null;
}

export function StatusPicker({ theme, issueId, label, currentKey, projectId }: StatusPickerProps) {
  const { colors } = theme;
  const listStatuses = useRpc(statusesRpc);
  const setStatus = useRpc(setStatusRpc);
  const queryClient = useQueryClient();
  const toast = useToast();
  const [open, setOpen] = useState(false);
  const statuses = useQuery({
    queryKey: ["multica", "statuses", projectId],
    queryFn: () => listStatuses({ projectId }),
    staleTime: 5 * 60_000,
    enabled: open,
  });
  const mutation = useMutation({
    mutationFn: (status: string) => setStatus({ issueId, status }),
    onSuccess: () => {
      setOpen(false);
      void queryClient.invalidateQueries({ queryKey: ["multica"] });
    },
    onError: (failure: Error) => toast.error(`Status change failed: ${failure.message}`),
  });

  return (
    <View style={{ gap: 8 }}>
      <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
        <Text style={{ width: 72, color: colors.foregroundMuted }}>Status</Text>
        <ValueDropdown
          theme={theme}
          accessibilityLabel="Change status"
          value={label}
          open={open}
          busy={mutation.isPending}
          onPress={() => setOpen(!open)}
        />
      </View>
      {open && (
        <>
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
        </>
      )}
    </View>
  );
}
