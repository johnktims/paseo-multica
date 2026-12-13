// The ticket page's title and description, with Edit (issue #89): one form for both, saved as a
// title change and a description change (only what changed). Works on Multica (`issue update
// --title`, `--description-stdin`) and on a local connection (the workspace's title, its metadata).
// Also the local ticket's "Archive workspace", which closes it.
import type { PluginTheme } from "@getpaseo/plugin";
import { Icon, useToast } from "@getpaseo/plugin/client/ui";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { Pressable, Text, View, type LayoutChangeEvent } from "react-native";
import { archiveIssueRpc, updateIssueRpc } from "../shared/contracts";
import { TextInput } from "./keyboard";
import { Modal } from "./modal";
import { ConfirmButtons } from "./pr-ui";
import { sourceKey, useKey, useRpc, useSource } from "./source";
import { useStored } from "./use-stored";
import { TapTarget } from "./tap-target";
import { buttonBox, buttonLabel, font, heights, iconSize, radii, space, weight } from "./tokens";
import { useCompactKeys } from "./shortcut-runtime";
import { paletteOf } from "./palette";
import { LinkedMarkdown } from "./link-chips";

interface HeadingProps {
  theme: PluginTheme;
  compact: boolean;
  issueId: string;
  title: string;
  description: string;
  onTitleLayout(event: LayoutChangeEvent): void;
}

export function TicketHeading({ theme, compact, issueId, title, description, onTitleLayout }: HeadingProps) {
  const colors = paletteOf(theme);
  // An edit under way is kept outside the component (use-stored.ts): a rotation that redraws the ticket
  // finds it open, with the text, until Save or Cancel (issue #187).
  const [edit, setEdit] = useStored<{ title: string; description: string }>(`ticket-edit:${sourceKey(useSource())}:${issueId}`);
  const editing = edit !== null;
  const setEditing = (open: boolean) => setEdit(open ? { title, description } : null);
  // Multica's ticket title: 24/32 semibold on a phone as on a desktop.
  const titleStyle = { color: colors.text, ...font.display, fontWeight: weight.semibold };
  if (editing) return <HeadingForm theme={theme} issueId={issueId} title={title} description={description} titleStyle={titleStyle} onDone={() => setEditing(false)} onTitleLayout={onTitleLayout} />;
  return (
    <View style={{ gap: space[3] }}>
      <View style={{ flexDirection: "row", alignItems: "flex-start", gap: space[2] }}>
        <Text selectable onLayout={onTitleLayout} style={{ ...titleStyle, flex: 1 }}>
          {title}
        </Text>
        <TapTarget size={heights.button} label="Edit title and description" onPress={() => setEditing(true)} face={(pressed) => ({ borderRadius: radii.md, backgroundColor: pressed ? colors.pressed : "transparent" })}>
          <Icon name="Pencil" size={iconSize.sm} color={colors.textMuted} />
        </TapTarget>
      </View>
      {description ? <LinkedMarkdown theme={theme}>{description}</LinkedMarkdown> : <Text style={{ ...font.body, color: colors.textMuted }}>No description.</Text>}
    </View>
  );
}

function HeadingForm({ theme, issueId, title, description, titleStyle, onDone, onTitleLayout }: { theme: PluginTheme; issueId: string; title: string; description: string; titleStyle: object; onDone(): void; onTitleLayout(event: LayoutChangeEvent): void }) {
  const compact = useCompactKeys();
  const colors = paletteOf(theme);
  const qk = useKey();
  const update = useRpc(updateIssueRpc);
  const queryClient = useQueryClient();
  const toast = useToast();
  const [edit, setEdit] = useStored<{ title: string; description: string }>(`ticket-edit:${sourceKey(useSource())}:${issueId}`);
  const nextTitle = edit?.title ?? title;
  const nextDescription = edit?.description ?? description;
  const setNextTitle = (value: string) => setEdit({ title: value, description: nextDescription });
  const setNextDescription = (value: string) => setEdit({ title: nextTitle, description: value });
  const save = useMutation({
    mutationFn: async () => {
      if (nextTitle.trim() !== title.trim()) await update({ issueId, change: { kind: "title", value: nextTitle.trim() } });
      if (nextDescription !== description) await update({ issueId, change: { kind: "description", value: nextDescription } });
    },
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: qk() });
      onDone();
    },
    onError: (failure: Error) => toast.error(`Couldn't save the change: ${failure.message}`),
  });
  const canSave = nextTitle.trim().length > 0 && !save.isPending;
  const input = { color: colors.text, borderWidth: 1, borderColor: colors.inputBorder, borderRadius: radii.md, paddingHorizontal: space[2.5], paddingVertical: space[2], backgroundColor: colors.surface };
  return (
    <View style={{ gap: space[2.5] }}>
      <TextInput accessibilityLabel="Ticket title" value={nextTitle} onChangeText={setNextTitle} onLayout={onTitleLayout} onSend={() => canSave && save.mutate()} canSend={canSave} autoFocus style={{ ...input, ...titleStyle }} />
      <TextInput
        accessibilityLabel="Ticket description"
        placeholder="Description"
        placeholderTextColor={colors.textMuted}
        value={nextDescription}
        onChangeText={setNextDescription}
        onSend={() => canSave && save.mutate()}
        canSend={canSave}
        multiline
        style={{ ...input, minHeight: 120, textAlignVertical: "top" }}
      />
      <View style={{ flexDirection: "row", justifyContent: "flex-end", gap: space[2] }}>
        <Pressable accessibilityRole="button" accessibilityLabel="Cancel editing" onPress={onDone} hitSlop={8} style={{ paddingHorizontal: space[3], paddingVertical: space[2], borderRadius: radii.md, borderWidth: 1, borderColor: colors.border }}>
          <Text style={{ ...font.body, color: colors.text }}>Cancel</Text>
        </Pressable>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Save title and description"
          accessibilityState={{ disabled: !canSave }}
          disabled={!canSave}
          onPress={() => save.mutate()}
          hitSlop={8}
          style={{ ...buttonBox(compact), backgroundColor: canSave ? colors.primary : colors.primaryDisabled }}
        >
          <Text style={{ ...buttonLabel, color: canSave ? colors.primaryText : colors.textMuted }}>{save.isPending ? "Saving…" : "Save"}</Text>
        </Pressable>
      </View>
    </View>
  );
}

// A local ticket is closed by archiving its workspace; it stays on the board as Done. A draft has no
// workspace yet, so it is just closed.
export function ArchiveWorkspace({ theme, compact, issueId, identifier, draft = false }: { theme: PluginTheme; compact: boolean; issueId: string; identifier: string; draft?: boolean }) {
  const what = draft ? "ticket" : "workspace";
  const colors = paletteOf(theme);
  const qk = useKey();
  const archive = useRpc(archiveIssueRpc);
  const queryClient = useQueryClient();
  const toast = useToast();
  const [confirming, setConfirming] = useState(false);
  const run = useMutation({
    mutationFn: () => archive({ issueId }),
    onSuccess: () => {
      setConfirming(false);
      toast.show(draft ? `Archived ${identifier}.` : `Archived ${identifier}'s workspace.`, { variant: "success" });
      void queryClient.invalidateQueries({ queryKey: qk() });
    },
    onError: (failure: Error) => toast.error(`Couldn't archive the ${what}: ${failure.message}`),
  });
  return (
    <>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={`Archive ${what}`}
        onPress={() => setConfirming(true)}
        hitSlop={8}
        style={({ pressed }) => ({ flexDirection: "row", alignItems: "center", gap: space[1.5], alignSelf: "flex-start", paddingHorizontal: space[2.5], paddingVertical: space[1.5], borderRadius: radii.md, borderWidth: 1, borderColor: colors.border, backgroundColor: pressed ? colors.pressed : "transparent" })}
      >
        <Icon name="Archive" size={iconSize.sm} color={colors.textMuted} />
        <Text style={{ color: colors.text, ...font.label }}>Archive {what}</Text>
      </Pressable>
      <Modal title={`Archive ${identifier}?`} open={confirming} onOpenChange={(next) => !next && setConfirming(false)}>
        <Modal.Content>
          <Text style={{ ...font.body, color: colors.text }}>
            {draft ? "Closes the ticket before it starts: it moves to Done." : "Closes the ticket: its Paseo workspace is archived and the ticket moves to Done. Paseo keeps a worktree that has uncommitted changes."}
          </Text>
          <ConfirmButtons
            theme={theme}
            compact={compact}
            cancel={{ label: "Keep it", onPress: () => setConfirming(false) }}
            confirm={{ label: run.isPending ? "Archiving…" : "Archive", accessibilityLabel: `Confirm archive ${what}`, destructive: true, disabled: run.isPending, onPress: () => run.mutate() }}
          />
        </Modal.Content>
      </Modal>
    </>
  );
}
