// A local ticket's agent waiting for a permission (issue #90): what it asks, with Deny and Allow,
// docked above the comment box so it is in view wherever the page is scrolled. The answer goes to
// the agent through Paseo (multica.permission.respond); the agent then carries on, or doesn't.
import type { PluginTheme } from "@getpaseo/plugin";
import { Icon, useToast } from "@getpaseo/plugin/client/ui";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Text, View } from "react-native";
import { permissionRespondRpc, type PermissionRequestView } from "../shared/contracts";
import { ConfirmButtons } from "./pr-ui";
import { useKey, useRpc } from "./source";
import { font, iconSize, radii, space, weight } from "./tokens";
import { paletteOf } from "./palette";

export function TicketPermissions({ theme, compact, issueId, permissions }: { theme: PluginTheme; compact: boolean; issueId: string; permissions: readonly PermissionRequestView[] }) {
  if (permissions.length === 0) return null;
  return (
    <View style={{ gap: space[2] }}>
      {permissions.map((request) => (
        <PermissionCard key={`${request.agentId}:${request.requestId}`} theme={theme} compact={compact} issueId={issueId} request={request} />
      ))}
    </View>
  );
}

function PermissionCard({ theme, compact, issueId, request }: { theme: PluginTheme; compact: boolean; issueId: string; request: PermissionRequestView }) {
  const colors = paletteOf(theme);
  const qk = useKey();
  const respond = useRpc(permissionRespondRpc);
  const queryClient = useQueryClient();
  const toast = useToast();
  const answer = useMutation({
    mutationFn: (allow: boolean) => respond({ issueId, agentId: request.agentId, requestId: request.requestId, allow }),
    onSuccess: (_result, allow) => {
      toast.show(allow ? `Allowed: ${request.title}` : `Denied: ${request.title}`, { variant: "success" });
      void queryClient.invalidateQueries({ queryKey: qk() });
    },
    onError: (failure: Error) => toast.error(`Couldn't answer ${request.agentName}: ${failure.message}`),
  });
  return (
    <View
      accessibilityLabel={`${request.agentName} is waiting for permission`}
      style={{ gap: space[2], padding: space[3], borderRadius: radii.lg, borderWidth: 1, borderColor: colors.warning, backgroundColor: colors.surface }}
    >
      <View style={{ flexDirection: "row", alignItems: "center", gap: space[2] }}>
        <Icon name="ShieldAlert" size={iconSize.md} color={colors.warning} />
        <Text style={{ flex: 1, color: colors.text, ...font.label, fontWeight: weight.semibold }} numberOfLines={2}>
          {request.agentName} is waiting for permission: {request.title}
        </Text>
      </View>
      {request.description ? (
        <Text style={{ color: colors.textMuted, ...font.label }} numberOfLines={4}>
          {request.description}
        </Text>
      ) : null}
      <ConfirmButtons
        theme={theme}
        compact={compact}
        cancel={{ label: answer.isPending && answer.variables === false ? "Denying…" : "Deny", accessibilityLabel: `Deny ${request.title}`, onPress: () => !answer.isPending && answer.mutate(false) }}
        confirm={{ label: answer.isPending && answer.variables === true ? "Allowing…" : "Allow", accessibilityLabel: `Allow ${request.title}`, disabled: answer.isPending, onPress: () => answer.mutate(true) }}
      />
    </View>
  );
}
