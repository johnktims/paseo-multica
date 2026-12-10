// The composer docked under the diff: a comment on the selected line(s) or a reply in a thread,
// plus the pending review bar. Docked rather than inline so it rides above the phone keyboard.
import type { PluginTheme } from "@getpaseo/plugin";
import { Icon } from "@getpaseo/plugin/client/ui";
import type { Dispatch } from "react";
import { Pressable, Text, View } from "react-native";
import { selectedText, type PatchFile } from "../shared/pr-diff";
import { TextInput } from "./keyboard";
import { composerLabel, type Draft, type ReviewAction, type ReviewState } from "./pr-review-state";
import { Button } from "./pr-ui";
import { font, iconSize, radii, space, weight } from "./tokens";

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

export function LineComposer({ theme, state, dispatch, file, hasPending, canComment, saving, onSend }: ComposerProps) {
  const { colors } = theme;
  const target = state.composer;
  if (!target) return null;
  const isLine = target.kind === "line";
  const ready = state.body.trim().length > 0 && !canComment;
  const primaryPending = isLine;
  return (
    <View style={{ gap: space[1.5], padding: space[2.5], borderTopWidth: 1, borderTopColor: colors.border, backgroundColor: colors.surface1 }}>
      <View style={{ flexDirection: "row", alignItems: "center", gap: space[1.5] }}>
        <Icon name={isLine ? "MessageSquarePlus" : "Reply"} size={iconSize.sm} color={colors.foregroundMuted} />
        <Text numberOfLines={1} style={{ flex: 1, color: colors.foreground, fontWeight: weight.semibold, ...font.label }}>
          {composerLabel(target)}
        </Text>
        {state.extending && <Text style={{ color: colors.accent, ...font.caption }}>Tap another line for a range</Text>}
        <Pressable accessibilityRole="button" accessibilityLabel="Cancel comment" onPress={() => dispatch({ type: "cancel" })} hitSlop={8}>
          <Icon name="X" size={iconSize.md} color={colors.foregroundMuted} />
        </Pressable>
      </View>
      {canComment ? <Text style={{ color: colors.statusWarning, ...font.caption }}>{canComment}</Text> : null}
      <TextInput
        accessibilityLabel={isLine ? "Line comment" : "Reply"}
        placeholder={isLine ? "Leave a comment" : "Write a reply"}
        placeholderTextColor={colors.foregroundMuted}
        value={state.body}
        onChangeText={(body) => dispatch({ type: "edit", body })}
        // Mod+Enter (or Enter, with "Enter sends" on) does what the primary button does.
        onSend={() => onSend(primaryPending)}
        canSend={ready && !(primaryPending && saving)}
        multiline
        autoFocus
        style={{ ...font.body, minHeight: 64, maxHeight: 180, color: colors.foreground, textAlignVertical: "top", borderWidth: 1, borderColor: colors.border, borderRadius: radii.md, padding: space[2], backgroundColor: colors.surface0 }}
      />
      <View style={{ flexDirection: "row", flexWrap: "wrap", gap: space[2], justifyContent: "flex-end", alignItems: "center" }}>
        {isLine && target.selection.side === "RIGHT" && file && (
          <Button theme={theme} small label="Suggest" accessibilityLabel="Insert a suggestion" icon={<Icon name="FilePen" size={iconSize.sm} color={colors.foreground} />} onPress={() => dispatch({ type: "suggest", lines: selectedText(file, target.selection) })} />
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
              shortcut="send"
              onPress={() => onSend(true)}
            />
          </>
        ) : (
          <Button theme={theme} small tone="primary" label="Reply" accessibilityLabel="Send reply" disabled={!ready} shortcut="send" onPress={() => onSend(false)} />
        )}
      </View>
    </View>
  );
}

export function DraftNotes({ theme, drafts, dispatch }: { theme: PluginTheme; drafts: Draft[]; dispatch: Dispatch<ReviewAction> }) {
  const { colors } = theme;
  if (!drafts.length) return null;
  return (
    <View style={{ paddingHorizontal: space[2.5], paddingVertical: space[1], gap: space[0.5], borderTopWidth: 1, borderTopColor: colors.border, backgroundColor: colors.surface1 }}>
      {drafts.map((draft) => (
        <View key={draft.id} style={{ flexDirection: "row", alignItems: "center", gap: space[1.5] }}>
          <Text numberOfLines={1} style={{ flex: 1, color: draft.status === "failed" ? colors.statusDanger : colors.foregroundMuted, ...font.caption }}>
            {draft.status === "failed" ? `Didn't send (${draft.error}): ` : draft.pending ? "Adding to your review: " : "Posting: "}
            {composerLabel(draft.target)} · {draft.body.split("\n")[0]}
          </Text>
          {draft.status === "failed" && (
            <Pressable accessibilityRole="button" accessibilityLabel="Dismiss failed comment" onPress={() => dispatch({ type: "dismissDraft", id: draft.id })}>
              <Text style={{ color: colors.accent, ...font.caption }}>Dismiss</Text>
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
      style={{ flexDirection: "row", alignItems: "center", gap: space[2], paddingHorizontal: space[3], paddingVertical: space[2], borderTopWidth: 1, borderTopColor: colors.border, backgroundColor: colors.surface2 }}
    >
      <Icon name="ClipboardList" size={iconSize.md} color={colors.statusWarning} />
      <Text style={{ flex: 1, color: colors.foreground, ...font.label }}>
        Your review · <Text style={{ fontWeight: weight.semibold }}>{count} pending comment{count === 1 ? "" : "s"}</Text>
      </Text>
      <Button theme={theme} small tone="primary" label={saving ? "Saving…" : "Finish review"} accessibilityLabel="Finish review" disabled={saving} onPress={onFinish} />
    </View>
  );
}
