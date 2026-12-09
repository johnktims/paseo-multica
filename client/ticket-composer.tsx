import type { PluginTheme } from "@getpaseo/plugin";
import { sourceKey, useSource } from "./source";
import { ticketDraftPrefix } from "./drafts";
import { useDraft } from "./use-draft";
import { Icon } from "@getpaseo/plugin/client/ui";
import { useEffect, useRef, useState } from "react";
import { Pressable, Text, View, type TextInput as NativeTextInput } from "react-native";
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
  // As soon as the comment is in the outbox.
  onQueued?(): void;
  // Once Multica has the comment.
  onSent?(): void;
  // Each new value focuses the box (the ticket's Comment shortcut).
  focusRequest?: number;
}

// A comment box: @ suggests the agents you can invoke, Send posts it. The main composer docks at the
// bottom of the ticket page; each thread card ends with a compact one for replies.
//
// Send hands the text to the device's outbox (client/outbox.ts) and clears the box at once: the
// comment shows in the timeline as it goes out, the box stays free for the next one, and nothing
// typed is lost if the send fails or the screen goes away.
export function Composer({ theme, issueId, identifier, parentId, agents, placeholder, accessibilityLabel, onFocus, onQueued, onSent, focusRequest }: ComposerProps) {
  const { colors } = theme;
  const source = sourceKey(useSource());
  // The text survives leaving the ticket (drafts.ts).
  const draftKey = ticketDraftPrefix(source, issueId) + (parentId ?? "");
  const { text: draft, setText: setDraft, latest } = useDraft(draftKey);
  const [focused, setFocused] = useState(false);
  const inputRef = useRef<NativeTextInput>(null);
  const reply = parentId !== null;
  useEffect(() => {
    if (focusRequest) inputRef.current?.focus();
  }, [focusRequest]);

  const send = () => {
    const content = latest();
    if (!content.trim()) return;
    setDraft("");
    queueComment({ source, issueId, identifier, parentId, content, draftKey }, onSent);
    onQueued?.();
    // Ready for the next one.
    inputRef.current?.focus();
  };

  const query = mentionQuery(draft);
  const suggestions = query !== null ? mentionSuggestions(agents, query) : [];
  const canSend = draft.trim().length > 0;
  const expanded = !reply || focused || draft.length > 0;

  return (
    <View
      style={{
        gap: 8,
        paddingHorizontal: 10,
        paddingVertical: reply && !expanded ? 6 : 8,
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
            setFocused(true);
            onFocus?.();
          }}
          onBlur={() => setFocused(false)}
          onSend={send}
          canSend={canSend}
          multiline
          numberOfLines={expanded ? 2 : 1}
          style={{
            flex: 1,
            minHeight: reply ? (expanded ? 40 : 22) : 44,
            maxHeight: 180,
            paddingVertical: 2,
            color: colors.foreground,
            fontSize: 14,
            textAlignVertical: "top",
          }}
        />
        {expanded && (
          <View style={{ flexDirection: "row", alignItems: "center", gap: 4 }}>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Mention an agent"
              hitSlop={6}
              onPress={() => {
                setDraft(`${draft}${draft && !/\s$/.test(draft) ? " " : ""}@`);
                inputRef.current?.focus();
              }}
              style={{ padding: 6 }}
            >
              <Icon name="AtSign" size={16} color={colors.foregroundMuted} />
            </Pressable>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={reply ? "Send reply" : "Send comment"}
              accessibilityState={{ disabled: !canSend }}
              disabled={!canSend}
              onPress={send}
              style={{ width: 30, height: 30, borderRadius: 15, alignItems: "center", justifyContent: "center", backgroundColor: canSend ? colors.accent : colors.surface2 }}
            >
              <Icon name="ArrowUp" size={16} color={canSend ? colors.accentForeground : colors.foregroundMuted} />
            </Pressable>
          </View>
        )}
      </View>
    </View>
  );
}
