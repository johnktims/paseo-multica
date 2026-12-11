import type { PluginTheme } from "@getpaseo/plugin";
import { useRpc, useKey } from "./source";
import { useToast } from "@getpaseo/plugin/client/ui";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Pressable, Text, View } from "react-native";
import { setStatusRpc, statusesRpc } from "../shared/contracts";
import { orderStatuses } from "./statuses";
import { useIsLocal } from "./local";
import { useChoiceFocus } from "./choice-focus";
import { useCompactKeys } from "./shortcut-runtime";
import { font, radii, space } from "./tokens";
import { paletteOf } from "./palette";

interface StatusOptionsProps {
  theme: PluginTheme;
  issueId: string;
  currentKey: string;
  projectId: string | null;
  onDone(): void;
  // Esc: close the choices and give focus back to what opened them (issue #153).
  onClose?(): void;
}

// The status chips. With a keyboard they take focus on the current status: arrows move, Enter picks,
// Esc closes (choice-focus.tsx).
export function StatusOptions({ theme, issueId, currentKey, projectId, onDone, onClose }: StatusOptionsProps) {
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
  const ordered = orderStatuses(statuses.data ?? []);
  // The chips in order: Automatic (local), then the workflow's statuses.
  const keys = [...(local ? ["auto"] : []), ...ordered.map((status) => status.key)];
  const keyboard = !useCompactKeys();
  const focus = useChoiceFocus({ count: statuses.data ? keys.length : 0, current: keys.indexOf(currentKey), enabled: keyboard, onClose: onClose ?? onDone });
  // The current status is a choice too, so focus can start on it; picking it just closes.
  const pick = (key: string) => (key === currentKey ? onDone() : mutation.mutate(key));
  const chip = (current: boolean, focused: boolean) => ({
    paddingHorizontal: space[2.5],
    paddingVertical: space[1.5],
    borderRadius: radii.full,
    borderWidth: 1,
    borderColor: current || focused ? colors.selectedBorder : colors.border,
    backgroundColor: current ? colors.selected : focused ? colors.hover : colors.surface,
  });

  return (
    <View style={{ gap: space[2] }}>
      <Text style={{ color: colors.textMuted, ...font.caption }}>
        {local ? "Set by hand, the status stays until you pick Automatic, which follows the agent again." : "Moving a ticket out of Backlog can start its assigned agent."}
      </Text>
      {statuses.error && <Text style={{ ...font.body, color: colors.danger }}>{statuses.error.message}</Text>}
      <View accessibilityRole="menu" accessibilityLabel="Statuses" {...focus.container} style={{ flexDirection: "row", flexWrap: "wrap", gap: space[1.5] }}>
        {keys.map((key, index) => {
          const status = ordered.find((item) => item.key === key);
          const name = status?.name ?? "Automatic";
          const current = key === currentKey;
          return (
            <Pressable
              key={key}
              {...focus.item(index)}
              accessibilityRole="button"
              accessibilityLabel={`Set status ${name}`}
              accessibilityState={{ selected: current, disabled: mutation.isPending }}
              disabled={mutation.isPending}
              onPress={() => pick(key)}
              style={chip(current, focus.focused === index)}
            >
              <Text style={{ ...font.body, color: colors.text }}>{name}</Text>
            </Pressable>
          );
        })}
      </View>
      {mutation.isPending && <Text style={{ color: colors.textMuted, ...font.caption }}>Saving…</Text>}
    </View>
  );
}
