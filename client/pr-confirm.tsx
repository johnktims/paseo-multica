// The two-tap confirmation for anything that changes GitHub: the first tap shows the exact gh
// command(s) the daemon will run as your GitHub user, the second runs them.
import type { PluginTheme } from "@getpaseo/plugin";
import { useKey, useRpc } from "./source";
import { useToast } from "@getpaseo/plugin/client/ui";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { Text, View } from "react-native";
import { prOpPreviewRpc, prOpRunRpc, type PrOp } from "../shared/contracts";
import { isStaleHead } from "../shared/pr-rules";
import { Button, ConfirmButtons, MONO, prPageKey } from "./pr-ui";
import { font, mono, radii, space } from "./tokens";
import { paletteOf } from "./palette";

interface ConfirmOpProps {
  theme: PluginTheme;
  repo: string;
  number: number;
  op: PrOp | null;
  label: string;
  tone?: "primary" | "danger" | "warning";
  // Shown instead of the button when the action isn't available.
  unavailable?: string | null;
  onDone?(message: string): void;
  // Each new value presses the button that is showing: the first shows the command, the next runs
  // it (Mod+Enter in the review summary).
  trigger?: number;
}

export function ConfirmOp({ theme, repo, number, op, label, tone = "primary", unavailable, onDone, trigger }: ConfirmOpProps) {
  const colors = paletteOf(theme);
  const preview = useRpc(prOpPreviewRpc);
  const run = useRpc(prOpRunRpc);
  const qk = useKey();
  const queryClient = useQueryClient();
  const toast = useToast();
  const [armed, setArmed] = useState<string | null>(null);
  const key = op ? JSON.stringify(op) : null;
  const shown = armed !== null && armed === key;
  const command = useQuery({
    queryKey: qk("pr-op-preview", repo, number, key),
    queryFn: () => preview({ repo, number, op: op! }),
    enabled: shown && op !== null,
    retry: false,
    staleTime: 0,
    gcTime: 0,
  });
  // The preview checks the head too: a refused preview reloads the PR the same way a refused run does.
  const staleCommand = isStaleHead(command.error);
  useEffect(() => {
    if (staleCommand) void queryClient.invalidateQueries({ queryKey: prPageKey(qk, repo, number) });
  }, [staleCommand]);
  const execute = useMutation({
    mutationFn: () => run({ repo, number, op: op! }),
    onSuccess: (result) => {
      toast.show(result.message);
      setArmed(null);
      void queryClient.invalidateQueries({ queryKey: prPageKey(qk, repo, number) });
      void queryClient.invalidateQueries({ queryKey: qk("pr-list") });
      void queryClient.invalidateQueries({ queryKey: qk("ticket-prs") });
      onDone?.(result.message);
    },
    onError: (failure: Error) => {
      toast.error(failure.message);
      // The branch moved since this was loaded: reload the PR, which shows what changed and
      // replaces this op (it names the old head) with one for the new head.
      if (isStaleHead(failure)) {
        setArmed(null);
        void queryClient.invalidateQueries({ queryKey: prPageKey(qk, repo, number) });
      }
    },
  });

  const ready = Boolean(command.data) && !execute.isPending;
  useEffect(() => {
    if (!trigger || unavailable || op === null) return;
    if (!shown) setArmed(key);
    else if (ready) execute.mutate();
  }, [trigger]);

  if (unavailable) return <Text style={{ color: colors.textMuted, ...font.caption }}>{unavailable}</Text>;
  if (!shown) {
    return (
      <Button
        theme={theme}
        tone={tone === "danger" ? "danger" : "primary"}
        label={`${label}…`}
        accessibilityLabel={`Review command for ${label}`}
        disabled={op === null}
        onPress={() => setArmed(key)}
        style={{ alignSelf: "flex-end" }}
      />
    );
  }
  return (
    <View style={{ gap: space[2] }}>
      <Text style={{ color: colors.textMuted, ...font.caption }}>This runs on the daemon machine as your GitHub user:</Text>
      <Text
        selectable
        accessibilityLabel="Command to run"
        style={{ color: command.error ? colors.danger : colors.text, ...mono.base, fontFamily: MONO, backgroundColor: colors.page, borderWidth: 1, borderColor: colors.border, padding: space[2], borderRadius: radii.md }}
      >
        {command.isPending ? "Building the command…" : command.error ? command.error.message : command.data!.commands.join("\n")}
      </Text>
      <ConfirmButtons
        theme={theme}
        cancel={{ label: "Back", accessibilityLabel: `Back from ${label}`, onPress: () => setArmed(null) }}
        confirm={{ label: execute.isPending ? "Running…" : `Confirm: ${label}`, accessibilityLabel: `Confirm ${label}`, destructive: tone === "danger", disabled: !ready, onPress: () => execute.mutate() }}
      />
    </View>
  );
}
