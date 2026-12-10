import type { PluginTheme } from "@getpaseo/plugin";
import { sourceKey, useSource } from "./source";
import { ticketDraftPrefix } from "./drafts";
import { useDraft } from "./use-draft";
import { Icon } from "@getpaseo/plugin/client/ui";
import { useEffect, useRef, useState } from "react";
import { Platform, Pressable, Text, View, type TextInput as NativeTextInput } from "react-native";
import { TapTarget } from "./tap-target";

// On the web the browser draws its own focus outline inside the rounded field, whose border already
// turns the accent colour on focus (as in search-view.tsx).
const NO_OUTLINE = (Platform.OS === "web" ? { outlineStyle: "none", outlineWidth: 0 } : {}) as object;
import { TextInput } from "./keyboard";
import { applyMention, mentionQuery, mentionSuggestions } from "./mention";
import { queueComment } from "./outbox-store";

interface ComposerProps {
  theme: PluginTheme;
  issueId: string;
  // The ticket key, for messages about it on other screens.
  identifier: string | null;
  // Set for the reply box at the end of a thread.
  parentId: string | null;
  agents: { id: string; name: string }[];
  placeholder: string;
  accessibilityLabel: string;
  onFocus?(): void;
  // As soon as the comment is in the outbox, with its outbox id.
  onQueued?(id: string): void;
  // Once Multica has the comment.
  onSent?(): void;
  // Each new value focuses the box (the ticket's Comment shortcut).
  focusRequest?: number;
  // The send button's label (default "Send comment" or "Send reply").
  sendLabel?: string;
}

// A comment box: @ suggests the agents you can invoke, Send posts it. The main composer docks at the
// bottom of the ticket page; each thread card ends with a small Reply button that opens a reply box in
// place, focused, and closes again when it is left empty.
//
// Send hands the text to the device's outbox (client/outbox.ts) and clears the box at once: the
// comment shows in the timeline as it goes out, the box stays free for the next one, and nothing
// typed is lost if the send fails or the screen goes away.
// A chat (issue #100) uses the same box: its `issueId` is the chat's outbox lane (outbox.ts
// chatLane) and it passes no agents, which leaves out @ mentions.
export function Composer({ theme, issueId, identifier, parentId, agents, placeholder, accessibilityLabel, onFocus, onQueued, onSent, focusRequest, sendLabel }: ComposerProps) {
  const { colors } = theme;
  const source = sourceKey(useSource());
  // The text survives leaving the ticket (drafts.ts).
  const draftKey = ticketDraftPrefix(source, issueId) + (parentId ?? "");
  const { text: draft, setText: setDraft, latest } = useDraft(draftKey);
  const [focused, setFocused] = useState(false);
  const focusedNow = useRef(false);
  const inputRef = useRef<NativeTextInput>(null);
  const reply = parentId !== null;
  // A reply box opens from its Reply button (or with a draft kept from before).
  const [open, setOpen] = useState(false);
  const shown = !reply || open || draft.length > 0;
  useEffect(() => {
    if (focusRequest) inputRef.current?.focus();
  }, [focusRequest]);
  useEffect(() => {
    if (open) inputRef.current?.focus();
  }, [open]);

  const send = () => {
    const content = latest();
    if (!content.trim()) return;
    setDraft("");
    const id = queueComment({ source, issueId, identifier, parentId, content, draftKey }, onSent);
    onQueued?.(id);
    // Ready for the next one.
    inputRef.current?.focus();
  };

  const query = mentionQuery(draft);
  const suggestions = query !== null ? mentionSuggestions(agents, query) : [];
  const canSend = draft.trim().length > 0;
  const expanded = shown;

  if (!shown) {
    return (
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={accessibilityLabel}
        onPress={() => setOpen(true)}
        // 28 tall: 8 of slop above and below makes 44.
        hitSlop={{ top: 8, bottom: 8, left: 4, right: 4 }}
        style={({ pressed }) => ({ alignSelf: "flex-start", flexDirection: "row", alignItems: "center", gap: 6, height: 28, paddingHorizontal: 8, marginLeft: -8, borderRadius: 6, backgroundColor: pressed ? colors.surface2 : "transparent" })}
      >
        <Icon name="Reply" size={14} color={colors.foregroundMuted} />
        <Text style={{ color: colors.foregroundMuted, fontSize: 13, fontWeight: "500" }}>Reply</Text>
      </Pressable>
    );
  }

  return (
    <View
      style={{
        gap: 8,
        paddingHorizontal: 10,
        paddingVertical: 8,
        borderRadius: 8,
        borderWidth: 1,
        borderColor: focused ? colors.accent : colors.border,
        backgroundColor: reply ? colors.surface0 : colors.surface1,
      }}
    >
      {suggestions.length > 0 && (
        <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 6 }}>
          {suggestions.map((agent) => (
            <Pressable
              key={agent.id}
              accessibilityRole="button"
              accessibilityLabel={`Mention ${agent.name}`}
              onPress={() => {
                setDraft(applyMention(draft, agent));
                inputRef.current?.focus();
              }}
              style={{ paddingHorizontal: 10, paddingVertical: 5, borderRadius: 999, backgroundColor: colors.surface2 }}
            >
              <Text style={{ color: colors.foreground }}>@{agent.name}</Text>
            </Pressable>
          ))}
        </View>
      )}
      <View style={{ flexDirection: "row", alignItems: "flex-end", gap: 8 }}>
        <TextInput
          ref={inputRef}
          accessibilityLabel={accessibilityLabel}
          placeholder={placeholder}
          placeholderTextColor={colors.foregroundMuted}
          value={draft}
          onChangeText={setDraft}
          onFocus={() => {
            focusedNow.current = true;
            setFocused(true);
            onFocus?.();
          }}
          onBlur={() => {
            focusedNow.current = false;
            setFocused(false);
            // An empty reply box closes back to its button once you leave it; the wait lets a tap on
            // Mention (which takes the focus first) land.
            if (reply) setTimeout(() => !focusedNow.current && !latest().length && setOpen(false), 200);
          }}
          onSend={send}
          canSend={canSend}
          multiline
          numberOfLines={expanded ? 2 : 1}
          style={{
            flex: 1,
            minHeight: reply ? 40 : 44,
            maxHeight: 180,
            paddingVertical: 2,
            color: colors.foreground,
            fontSize: 14,
            textAlignVertical: "top",
            ...NO_OUTLINE,
          }}
        />
        {expanded && (
          <View style={{ flexDirection: "row", alignItems: "center", gap: 4 }}>
            {/* 28 and 30 drawn, 44 × 44 to tap (tap-target.tsx). */}
            {agents.length > 0 && <TapTarget
              size={28}
              label="Mention an agent"
              onPress={() => {
                setDraft(`${draft}${draft && !/\s$/.test(draft) ? " " : ""}@`);
                inputRef.current?.focus();
              }}
            >
              <Icon name="AtSign" size={16} color={colors.foregroundMuted} />
            </TapTarget>}
            <TapTarget size={30} label={sendLabel ?? (reply ? "Send reply" : "Send comment")} state={{ disabled: !canSend }} disabled={!canSend} onPress={send} face={() => ({ borderRadius: 15, backgroundColor: canSend ? colors.accent : colors.surface2 })}>
              <Icon name="ArrowUp" size={16} color={canSend ? colors.accentForeground : colors.foregroundMuted} />
            </TapTarget>
          </View>
        )}
      </View>
    </View>
  );
}
