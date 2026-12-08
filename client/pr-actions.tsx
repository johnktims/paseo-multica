import type { PluginTheme } from "@getpaseo/plugin";
import { useRpc } from "@getpaseo/plugin/client";
import { useToast } from "@getpaseo/plugin/client/ui";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { Pressable, Text, View } from "react-native";
import { TextInput } from "./keyboard";
import { addCommentRpc, prActRpc, prPreviewRpc, type PrActionInput, type PrSummary } from "../shared/contracts";
import { NEEDS_BODY, TAKES_BODY, TITLES, type PanelKind } from "./pr-panels";
import { sendInBackground } from "./session";

interface ActionPanelProps {
  theme: PluginTheme;
  pr: PrSummary;
  kind: PanelKind;
  inline: { path: string; line: number } | null;
  issueId: string | null;
  onClose(): void;
}

export function ActionPanel({ theme, pr, kind, inline, issueId, onClose }: ActionPanelProps) {
  const { colors } = theme;
  const preview = useRpc(prPreviewRpc);
  const act = useRpc(prActRpc);
  const postComment = useRpc(addCommentRpc);
  const queryClient = useQueryClient();
  const toast = useToast();
  const [body, setBody] = useState("");
  const [armed, setArmed] = useState<string | null>(null);

  const input: PrActionInput | null =
    kind === "agent" ? null : { repo: pr.repo, number: pr.number, action: kind, body, inline: kind === "comment" ? inline : null };
  const ready = !NEEDS_BODY.includes(kind) || body.trim().length > 0;
  const command = useQuery({
    queryKey: ["multica", "pr-preview", input],
    queryFn: () => preview(input!),
    enabled: armed !== null && input !== null,
  });
  const run = useMutation({
    mutationFn: () => act(input!),
    onSuccess: (result) => {
      toast.show(result.message);
      void queryClient.invalidateQueries({ queryKey: ["multica"] });
      onClose();
    },
    onError: (failure: Error) => toast.error(failure.message),
  });

  function tellAgent() {
    if (!issueId) return;
    const content = `About ${pr.url}${inline ? ` (${inline.path}:${inline.line})` : ""}:\n\n${body.trim()}`;
    sendInBackground(
      { issueId, content, parentId: null, parentAuthor: null },
      () => postComment({ issueId, content, parentId: null }),
      (message) => toast.error(`Message to the agent didn't send: ${message}`),
      () => void queryClient.invalidateQueries({ queryKey: ["multica", "comments", issueId] }),
    );
    toast.show("Sent to the ticket's agent.");
    onClose();
  }

  return (
    <View style={{ gap: 8, padding: 10, borderRadius: 8, borderWidth: 1, borderColor: colors.accent, backgroundColor: colors.surface1 }}>
      <View style={{ flexDirection: "row", alignItems: "center" }}>
        <Text style={{ flex: 1, color: colors.foreground, fontWeight: "600" }}>
          {TITLES[kind]}
          {inline && (kind === "comment" || kind === "agent") ? ` · ${inline.path.split("/").pop()}:${inline.line}` : ""}
        </Text>
        <Pressable accessibilityRole="button" onPress={onClose}>
          <Text style={{ color: colors.accent }}>Cancel</Text>
        </Pressable>
      </View>
      {kind === "agent" && (
        <Text style={{ color: colors.foregroundMuted, fontSize: 12 }}>Posts to the Multica ticket, so it reaches the agent working on it.</Text>
      )}
      {TAKES_BODY.includes(kind) && (
        <TextInput
          accessibilityLabel={TITLES[kind]}
          placeholder={kind === "approve" ? "Optional note" : "Write it here"}
          placeholderTextColor={colors.foregroundMuted}
          value={body}
          onChangeText={(text) => {
            setBody(text);
            setArmed(null);
          }}
          multiline
          style={{ minHeight: 64, color: colors.foreground, textAlignVertical: "top", borderWidth: 1, borderColor: colors.border, borderRadius: 6, padding: 8 }}
        />
      )}
      {kind === "agent" ? (
        <Pressable
          accessibilityRole="button"
          disabled={!ready}
          onPress={tellAgent}
          style={{ alignSelf: "flex-end", paddingHorizontal: 14, paddingVertical: 8, borderRadius: 6, backgroundColor: ready ? colors.accent : colors.surface2 }}
        >
          <Text style={{ color: ready ? colors.accentForeground : colors.foregroundMuted }}>Send to agent</Text>
        </Pressable>
      ) : armed === null ? (
        <Pressable
          accessibilityRole="button"
          disabled={!ready}
          onPress={() => setArmed(body)}
          style={{ alignSelf: "flex-end", paddingHorizontal: 14, paddingVertical: 8, borderRadius: 6, borderWidth: 1, borderColor: colors.accent, opacity: ready ? 1 : 0.4 }}
        >
          <Text style={{ color: colors.accent }}>Review command</Text>
        </Pressable>
      ) : (
        <View style={{ gap: 8 }}>
          <Text style={{ color: colors.foregroundMuted, fontSize: 12 }}>This runs as your GitHub user:</Text>
          <Text selectable style={{ color: colors.foreground, fontSize: 12, fontFamily: "Menlo", backgroundColor: colors.surface0, padding: 8, borderRadius: 6 }}>
            {command.isPending ? "Building the command…" : command.error ? command.error.message : command.data?.command}
          </Text>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={`Confirm ${TITLES[kind]}`}
            disabled={!command.data || run.isPending}
            onPress={() => run.mutate()}
            style={{ alignSelf: "flex-end", paddingHorizontal: 14, paddingVertical: 8, borderRadius: 6, backgroundColor: command.data ? colors.accent : colors.surface2 }}
          >
            <Text style={{ color: command.data ? colors.accentForeground : colors.foregroundMuted }}>
              {run.isPending ? "Running…" : `Confirm: ${TITLES[kind]}`}
            </Text>
          </Pressable>
        </View>
      )}
    </View>
  );
}
