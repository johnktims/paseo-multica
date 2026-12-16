import { PriorityReply } from "./priority-tickets";
import type { PluginTheme } from "@getpaseo/plugin";
import { sourceKey, useSource } from "./source";
import { ticketDraftPrefix } from "./drafts";
import { useDraft, useDraftFocus } from "./use-draft";
import type { ChatPage } from "../shared/chat-page";
import type { OutboxContext } from "./outbox";
import { Icon } from "@getpaseo/plugin/client/ui";
import { useContext, useEffect, useRef, useState, type ReactNode } from "react";
import { Platform, Pressable, Text, View, type TextInput as NativeTextInput } from "react-native";
import { TapTarget } from "./tap-target";
import type { StagedFile } from "../shared/contracts";
import { AttachButton, PasteImageButton, PendingImagesRow, useImageLimit } from "./image-attach";
import { isDraftHeld, readyFiles, sendState } from "./pending-images";
import { clearImages, pendingImages, restoreImages, usePendingImages } from "./pending-images-store";

// On the web the browser draws its own focus outline inside the rounded field, whose border already
// turns the accent colour on focus (as in search-view.tsx).
const NO_OUTLINE = (Platform.OS === "web" ? { outlineStyle: "none", outlineWidth: 0 } : {}) as object;
import { TextInput } from "./keyboard";
import { applyMention, mentionQuery, mentionSuggestions } from "./mention";
import { queueComment } from "./outbox-store";
import { useMentionBox } from "./mention-box";
import { font, heights, iconSize, radii, space, weight } from "./tokens";
import { paletteOf } from "./palette";

export interface ComposerContext {
  // The page the chip stands for.
  page: ChatPage;
  chip: ReactNode;
  wrap(content: string): string;
  active: boolean;
  used(): void;
}

interface ComposerProps {
  theme: PluginTheme;
  issueId: string;
  // The ticket key, for messages about it on other screens.
  identifier: string | null;
  // Set for the reply box at the end of a thread.
  parentId: string | null;
  compact?: boolean;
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
  // A chat's context chip above the box (issue #156) and what it adds to the message; `used` is told
  // when a message went out with it.
  context?: ComposerContext | null;
  // Chat: takes the message in place of the outbox (a new chat is made first, then the message is queued).
  // `restore` puts the text back in the box if that fails.
  submit?(content: string, restore: () => void, context: OutboxContext | null, files: StagedFile[]): void;
}

// A comment box: @ suggests the agents you can invoke, Send posts it. The main composer docks at the
// bottom of the ticket page; each thread card ends with a Reply action that opens a reply box in
// place, focused, and closes again when it is left empty.
//
// Send hands the text to the device's outbox (client/outbox.ts) and clears the box at once: the
// comment shows in the timeline as it goes out, the box stays free for the next one, and nothing
// typed is lost if the send fails or the screen goes away.
// A chat (issue #100) uses the same box: its `issueId` is the chat's outbox lane (outbox.ts
// chatLane) and it passes no agents, which leaves out @ mentions.
export function Composer({ theme, issueId, identifier, parentId, compact = false, agents, placeholder, accessibilityLabel, onFocus, onQueued, onSent, focusRequest, sendLabel, context, submit }: ComposerProps) {
  const colors = paletteOf(theme);
  const source = sourceKey(useSource());
  // The text survives leaving the ticket (drafts.ts).
  const draftKey = ticketDraftPrefix(source, issueId) + (parentId ?? "");
  const { text: draft, setText: setDraft, latest } = useDraft(draftKey);
  // The box shows a mention as "@Name"; the draft and the comment keep its link (mention-box.ts).
  const box = useMentionBox(draft, setDraft, latest);
  const [focused, setFocused] = useState(false);
  const focusedNow = useRef(false);
  const inputRef = useRef<NativeTextInput>(null);
  const reply = parentId !== null;
  // A reply box opens from its Reply button (or with a draft kept from before).
  const [open, setOpen] = useState(false);
  const shown = !reply || open || draft.length > 0 || pendingImages(draftKey).length > 0;
  useEffect(() => {
    if (focusRequest) inputRef.current?.focus();
  }, [focusRequest]);
  useEffect(() => {
    if (open) inputRef.current?.focus();
  }, [open]);
  // The outbox's Edit put a comment back here: focused, caret at the end (issue #157).
  useDraftFocus(draftKey, inputRef, () => box.value.length, reply ? () => setOpen(true) : undefined);

  // Images waiting to go with it (SWE-1658), staged on this source's host as they are picked.
  const images = usePendingImages(draftKey);
  const priority = useContext(PriorityReply);
  const send = () => {
    const content = latest();
    const current = pendingImages(draftKey);
    const ready = sendState(content, current);
    if (!ready.canSend) return;
    const files = readyFiles(current);
    setDraft("");
    clearImages(draftKey);
    const went = context?.active ? { text: content, page: context.page } : null;
    const wrapped = went && content.trim() ? context!.wrap(content) : content;
    if (went && content.trim()) context!.used();
    if (submit) {
      submit(wrapped, () => {
        setDraft(content);
        restoreImages(draftKey, files);
      }, went, files);
      return;
    }
    const review = priority?.source === source && priority.issueId === issueId ? priority : null;
    const id = queueComment({ source, issueId, identifier, parentId, content: wrapped, draftKey, context: went, files, ...(review ? { priorityAt: review.at } : {}) }, review?.onSent ?? onSent);
    onQueued?.(id);
    // Ready for the next one.
    inputRef.current?.focus();
  };

  const query = mentionQuery(draft);
  const suggestions = query !== null ? mentionSuggestions(agents, query) : [];
  const { canSend, waiting, failed } = sendState(draft, images);
  const expanded = shown;
  const imageLimit = useImageLimit(issueId, parentId ?? null);

  if (!shown) {
    return (
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={accessibilityLabel}
        onPress={() => setOpen(true)}
        hitSlop={compact ? undefined : { top: 8, bottom: 8, left: 4, right: 4 }}
        style={({ pressed }) => ({
          alignSelf: compact ? "stretch" : "flex-start",
          flexDirection: "row",
          alignItems: "center",
          gap: space[1.5],
          height: compact ? heights.tap : heights.button,
          paddingHorizontal: space[2],
          marginLeft: -space[2],
          marginRight: compact ? -space[2] : 0,
          borderRadius: radii.md,
          backgroundColor: pressed ? colors.pressed : "transparent",
        })}
      >
        <Icon name="Reply" size={iconSize.sm} color={colors.textMuted} />
        <Text style={{ color: colors.textMuted, ...font.label, fontWeight: weight.medium }}>Reply</Text>
      </Pressable>
    );
  }

  return (
    <View
      style={{
        gap: space[2],
        paddingHorizontal: space[3],
        paddingVertical: space[2],
        borderRadius: radii.lg,
        borderWidth: 1,
        borderColor: focused ? colors.focusRing : colors.inputBorder,
        backgroundColor: reply ? colors.page : colors.surface,
      }}
    >
      {context?.chip}
      <PendingImagesRow theme={theme} draftKey={draftKey} />
      {suggestions.length > 0 && (
        <View style={{ flexDirection: "row", flexWrap: "wrap", gap: space[1.5] }}>
          {suggestions.map((agent) => (
            <Pressable
              key={agent.id}
              accessibilityRole="button"
              accessibilityLabel={`Mention ${agent.name}`}
              onPress={() => {
                setDraft(applyMention(draft, agent));
                inputRef.current?.focus();
              }}
              style={{ paddingHorizontal: space[2.5], height: heights.chip, justifyContent: "center", borderRadius: radii.full, backgroundColor: colors.control }}
            >
              <Text style={{ color: colors.text, ...font.label }}>@{agent.name}</Text>
            </Pressable>
          ))}
        </View>
      )}
      <View style={{ flexDirection: "row", alignItems: "flex-end", gap: space[2] }}>
        <TextInput
          ref={inputRef}
          accessibilityLabel={accessibilityLabel}
          placeholder={placeholder}
          placeholderTextColor={colors.textMuted}
          {...box}
          onFocus={() => {
            focusedNow.current = true;
            setFocused(true);
            onFocus?.();
          }}
          onBlur={() => {
            focusedNow.current = false;
            setFocused(false);
            // An empty reply box closes back to its button once you leave it; the wait lets a tap on
            // Mention (which takes the focus first) land. It stays open while it has images or an
            // attach or paste frame is still busy with a tap (SWE-1679).
            if (reply) setTimeout(() => !focusedNow.current && !latest().length && !pendingImages(draftKey).length && !isDraftHeld(draftKey) && setOpen(false), 200);
          }}
          onSend={send}
          onPick={suggestions.length > 0 ? () => setDraft(applyMention(draft, suggestions[0]!)) : undefined}
          canSend={canSend}
          multiline
          numberOfLines={expanded ? 2 : 1}
          style={{
            flex: 1,
            minHeight: reply ? 40 : 44,
            maxHeight: 180,
            paddingVertical: space[0.5],
            color: colors.text,
            ...font.prose,
            textAlignVertical: "top",
            ...NO_OUTLINE,
          }}
        />
        {expanded && (
          <View style={{ flexDirection: "row", alignItems: "center", gap: space[1] }}>
            <AttachButton theme={theme} draftKey={draftKey} blocked={imageLimit} />
            <PasteImageButton theme={theme} draftKey={draftKey} blocked={imageLimit} />
            {/* 28 drawn, 44 × 44 to tap (tap-target.tsx). */}
            {agents.length > 0 && <TapTarget
              size={heights.button}
              label="Mention an agent"
              onPress={() => {
                setDraft(`${draft}${draft && !/\s$/.test(draft) ? " " : ""}@`);
                inputRef.current?.focus();
              }}
            >
              <Icon name="AtSign" size={iconSize.md} color={colors.textMuted} />
            </TapTarget>}
            <TapTarget size={heights.button} label={waiting ? "Send (waiting for images to upload)" : failed ? "Send (an image wasn't attached)" : sendLabel ?? (reply ? "Send reply" : "Send comment")} state={{ disabled: !canSend }} disabled={!canSend} onPress={send} face={() => ({ borderRadius: radii.full, backgroundColor: canSend ? colors.primary : colors.primaryDisabled })}>
              <Icon name="ArrowUp" size={iconSize.md} color={canSend ? colors.primaryText : colors.textMuted} />
            </TapTarget>
          </View>
        )}
      </View>
    </View>
  );
}
