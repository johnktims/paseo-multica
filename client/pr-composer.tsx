// The composer docked under the diff: a comment on the selected line(s) or a reply in a thread,
// plus the pending review bar. Docked rather than inline so it rides above the phone keyboard.
import type { PluginTheme } from "@getpaseo/plugin";
import { Icon } from "@getpaseo/plugin/client/ui";
import type { Dispatch } from "react";
import { Platform, Pressable, Text, View, type NativeSyntheticEvent, type TextInputKeyPressEventData } from "react-native";
import { selectedText, type PatchFile } from "../shared/pr-diff";
import { TextInput } from "./keyboard";
import { composerLabel, type Draft, type ReviewAction, type ReviewState } from "./pr-review-state";
import { Button } from "./pr-ui";

interface ComposerProps {
  theme: PluginTheme;
  state: ReviewState;
  dispatch: Dispatch<ReviewAction>;
  file: PatchFile | null;
  hasPending: boolean;
  canComment: string | null;
  // A queued comment is still saving: wait before queueing another.
  saving: boolean;
  onSend(pending: boolean): void;
}

// Cmd/Ctrl+Enter sends, on keyboards that have them.
export function isSendShortcut(event: NativeSyntheticEvent<TextInputKeyPressEventData>): boolean {
  const native = event.nativeEvent as TextInputKeyPressEventData & { metaKey?: boolean; ctrlKey?: boolean };
  return native.key === "Enter" && Boolean(native.metaKey || native.ctrlKey);
}

export function LineComposer({ theme, state, dispatch, file, hasPending, canComment, saving, onSend }: ComposerProps) {
  const { colors } = theme;
  const target = state.composer;
  if (!target) return null;
  const isLine = target.kind === "line";
  const ready = state.body.trim().length > 0 && !canComment;
  const primaryPending = isLine;
  return (
    <View style={{ gap: 6, padding: 10, borderTopWidth: 1, borderTopColor: colors.border, backgroundColor: colors.surface1 }}>
      <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
        <Icon name={isLine ? "MessageSquarePlus" : "Reply"} size={14} color={colors.foregroundMuted} />
        <Text numberOfLines={1} style={{ flex: 1, color: colors.foreground, fontWeight: "600", fontSize: 13 }}>
          {composerLabel(target)}
        </Text>
        {state.extending && <Text style={{ color: colors.accent, fontSize: 12 }}>Tap another line for a range</Text>}
        <Pressable accessibilityRole="button" accessibilityLabel="Cancel comment" onPress={() => dispatch({ type: "cancel" })} hitSlop={8}>
          <Icon name="X" size={16} color={colors.foregroundMuted} />
        </Pressable>
      </View>
      {canComment ? <Text style={{ color: colors.statusWarning, fontSize: 12 }}>{canComment}</Text> : null}
      <TextInput
        accessibilityLabel={isLine ? "Line comment" : "Reply"}
        placeholder={isLine ? "Leave a comment" : "Write a reply"}
        placeholderTextColor={colors.foregroundMuted}
        value={state.body}
        onChangeText={(body) => dispatch({ type: "edit", body })}
        onKeyPress={(event) => {
          if (Platform.OS === "web" && isSendShortcut(event) && ready && !(primaryPending && saving)) onSend(primaryPending);
        }}
        multiline
        autoFocus
        style={{ minHeight: 64, maxHeight: 180, color: colors.foreground, textAlignVertical: "top", borderWidth: 1, borderColor: colors.border, borderRadius: 6, padding: 8, backgroundColor: colors.surface0 }}
      />
      <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8, justifyContent: "flex-end", alignItems: "center" }}>
        {isLine && target.selection.side === "RIGHT" && file && (
          <Button theme={theme} small label="Suggest" accessibilityLabel="Insert a suggestion" icon={<Icon name="FilePen" size={13} color={colors.foreground} />} onPress={() => dispatch({ type: "suggest", lines: selectedText(file, target.selection) })} />
        )}
        <View style={{ flex: 1 }} />
        {isLine ? (
          <>
            <Button theme={theme} small label="Comment now" accessibilityLabel="Post this comment now" disabled={!ready} onPress={() => onSend(false)} />
            <Button
              theme={theme}
              small
              tone="primary"
              label={saving ? "Saving…" : hasPending ? "Add to review" : "Start a review"}
              accessibilityLabel={hasPending ? "Add to review" : "Start a review"}
              disabled={!ready || saving}
              onPress={() => onSend(true)}
            />
          </>
        ) : (
          <Button theme={theme} small tone="primary" label="Reply" accessibilityLabel="Send reply" disabled={!ready} onPress={() => onSend(false)} />
        )}
      </View>
    </View>
  );
}

export function DraftNotes({ theme, drafts, dispatch }: { theme: PluginTheme; drafts: Draft[]; dispatch: Dispatch<ReviewAction> }) {
  const { colors } = theme;
  if (!drafts.length) return null;
  return (
    <View style={{ paddingHorizontal: 10, paddingVertical: 4, gap: 2, borderTopWidth: 1, borderTopColor: colors.border, backgroundColor: colors.surface1 }}>
      {drafts.map((draft) => (
        <View key={draft.id} style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
          <Text numberOfLines={1} style={{ flex: 1, color: draft.status === "failed" ? colors.statusDanger : colors.foregroundMuted, fontSize: 12 }}>
            {draft.status === "failed" ? `Didn't send (${draft.error}): ` : draft.pending ? "Adding to your review: " : "Posting: "}
            {composerLabel(draft.target)} · {draft.body.split("\n")[0]}
          </Text>
          {draft.status === "failed" && (
            <Pressable accessibilityRole="button" accessibilityLabel="Dismiss failed comment" onPress={() => dispatch({ type: "dismissDraft", id: draft.id })}>
              <Text style={{ color: colors.accent, fontSize: 12 }}>Dismiss</Text>
            </Pressable>
          )}
        </View>
      ))}
    </View>
  );
}

export function PendingBar({ theme, count, saving, onFinish }: { theme: PluginTheme; count: number; saving: boolean; onFinish(): void }) {
  const { colors } = theme;
  if (count === 0) return null;
  return (
    <View
      accessibilityLabel={`Pending review with ${count} comment${count === 1 ? "" : "s"}`}
      style={{ flexDirection: "row", alignItems: "center", gap: 8, paddingHorizontal: 12, paddingVertical: 8, borderTopWidth: 1, borderTopColor: colors.border, backgroundColor: colors.surface2 }}
    >
      <Icon name="ClipboardList" size={16} color={colors.statusWarning} />
      <Text style={{ flex: 1, color: colors.foreground, fontSize: 13 }}>
        Your review · <Text style={{ fontWeight: "600" }}>{count} pending comment{count === 1 ? "" : "s"}</Text>
      </Text>
      <Button theme={theme} small tone="primary" label={saving ? "Saving…" : "Finish review"} accessibilityLabel="Finish review" disabled={saving} onPress={onFinish} />
    </View>
  );
}
