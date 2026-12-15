// Edit, the up arrow and Cancel on a comment of yours still waiting behind an agent's run (issue
// #188), as Paseo's composer queue has them on a queued message: Edit takes it back and puts its
// text in the comment box, the arrow sends it into the running turn now, Cancel takes it back so
// the agent never gets it. Each is one call to the comment's host (server/queued-comment.ts, or
// Paseo's own queue on a local connection), so a phone closed straight after the tap changes
// nothing. The comment otherwise looks like any other; its "Queued · …" line is the only sign it
// waits, and the buttons sit at the end of that line. Afterwards the comment says once, quietly,
// what happened (shared/queued-comment.ts queuedNote).
//
// A chat message waiting behind the agent's reply has the same three (QueuedTarget.chatId), through
// chatQueuedRpc; its Edit opens the text in a dialog (QueuedChatEditor, one per chat) and changes it
// where it waits.
import type { PluginTheme } from "@getpaseo/plugin";
import { Icon, useToast } from "@getpaseo/plugin/client/ui";
import { useQueryClient } from "@tanstack/react-query";
import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { Text, View } from "react-native";
import { chatQueuedRpc, queuedCommentRpc, type ChatQueuedOutcome, type Comment, type QueuedOutcome } from "../shared/contracts";
import { queuedNote, type QueuedActions } from "../shared/queued-comment";
import { queuedChatNote, splitPage } from "../shared/queued-chat";
import { readDraft, requestDraftFocus, ticketDraftPrefix, writeDraft } from "./drafts";
import { TextInput } from "./keyboard";
import { Modal } from "./modal";
import { queueComment } from "./outbox-store";
import { ConfirmButtons } from "./pr-ui";
import { useKey, useRpc, useSource } from "./source";
import { sourceKey } from "./source-key";
import { TapTarget } from "./tap-target";
import { showUndoToast } from "./undo-toast";
import { useDraft } from "./use-draft";
import { font, iconSize, radii, space } from "./tokens";
import { paletteOf } from "./palette";

// ---- The notes and the moves in flight, per comment, for the session ----------------------------

interface Store {
  notes: Map<string, string>;
  busy: Set<string>;
  version: number;
  listeners: Set<() => void>;
}

function store(): Store {
  const scope = globalThis as unknown as Record<symbol, Store | undefined>;
  return (scope[Symbol.for("paseo-multica.queued-comment.v1")] ??= { notes: new Map(), busy: new Set(), version: 0, listeners: new Set() });
}

function changed() {
  const shared = store();
  shared.version += 1;
  for (const listener of [...shared.listeners]) listener();
}

function subscribe(listener: () => void) {
  store().listeners.add(listener);
  return () => void store().listeners.delete(listener);
}

export function useQueuedState(commentId: string): { note: string | null; busy: boolean } {
  useSyncExternalStore(subscribe, () => store().version, () => store().version);
  return { note: store().notes.get(commentId) ?? null, busy: store().busy.has(commentId) };
}

// ---- The action -------------------------------------------------------------------------------

// Back in the message box, after anything typed there, with the box focused.
function toBox(key: string, words: string) {
  const typed = readDraft<string>(key) ?? "";
  writeDraft(key, typed.trim() ? `${typed.replace(/\s+$/, "")}\n\n${words}` : words);
  requestDraftFocus(key);
}

export type QueuedAction = "steer" | "edit" | "cancel";

export interface QueuedTarget {
  issueId: string;
  identifier: string;
  comment: Comment;
  actions: QueuedActions;
  // The comment is the last thing where it stands (the newest thread, or its thread's newest
  // reply), so sending it again after Cancel puts it back in the same place: Undo. Otherwise Cancel
  // asks first.
  last: boolean;
  // A chat message waiting behind the agent's reply (`issueId` is then the chat's lane and
  // `identifier` the agent's name): the same three, through chatQueuedRpc. Its Edit changes the
  // text where the message waits instead of taking it back.
  chatId?: string;
  // The chat's reply in flight as the page shows it: the up arrow steers into that one only.
  turnId?: string | null;
}

type Outcome = QueuedOutcome | ChatQueuedOutcome;

// Runs one of the three on the comment's host. Shared by the buttons and the desktop key. `text`:
// the new text of a chat message's Edit.
export function useQueuedAction(): (target: QueuedTarget, action: QueuedAction, text?: string) => Promise<Outcome | null> {
  const call = useRpc(queuedCommentRpc);
  const callChat = useRpc(chatQueuedRpc);
  const source = useSource();
  const qk = useKey();
  const queryClient = useQueryClient();
  const toast = useToast();
  return async (target, action, text) => {
    const { comment, actions, issueId } = target;
    const shared = store();
    if (shared.busy.has(comment.id)) return null;
    shared.busy.add(comment.id);
    changed();
    const draftKey = ticketDraftPrefix(sourceKey(source), issueId);
    try {
      if (target.chatId) {
        const chatId = target.chatId;
        const result = await callChat({ chatId, messageId: comment.id, action: action === "steer" ? "steer" : action === "cancel" ? "withdraw" : "replace", ...(action === "edit" ? { content: text ?? comment.content } : {}), ...(action === "steer" && target.turnId ? { turnId: target.turnId } : {}) });
        void queryClient.invalidateQueries({ queryKey: qk("chat", chatId) });
        void queryClient.invalidateQueries({ queryKey: qk("chats") });
        if (result.outcome === "withdrawn") {
          const words = result.content ?? comment.content;
          if (target.last) showUndoToast("Message withdrawn.", () => void queueComment({ source: sourceKey(source), issueId, identifier: target.identifier, parentId: null, content: words, draftKey }));
          else toast.show("Message withdrawn.");
          return result.outcome;
        }
        if (result.outcome === "unsent") {
          toBox(draftKey, result.content ?? text ?? comment.content);
          toast.error(`It was taken out of the queue, and Multica didn't confirm it was sent again. Its text is in the message box: check the chat before sending it.`);
          return result.outcome;
        }
        // An edit that found the message already gone in: the new text isn't lost.
        if (action === "edit" && result.outcome !== "edited" && result.outcome !== "moved" && text && text !== comment.content) toBox(draftKey, text);
        const note = queuedChatNote(result.outcome, result.agentName);
        if (note) shared.notes.set(result.messageId ?? comment.id, note);
        return result.outcome;
      }
      const result = await call({ issueId, commentId: comment.id, runId: actions.runId, action: action === "steer" ? "steer" : "withdraw" });
      for (const key of ["activity", "comments", "issue"]) void queryClient.invalidateQueries({ queryKey: qk(key, issueId) });
      void queryClient.invalidateQueries({ queryKey: qk("issues") });
      if (result.outcome === "withdrawn") {
        const commentDraft = draftKey + (result.parentId ?? "");
        const words = result.content ?? comment.content;
        if (action === "edit") {
          // As Paseo's Edit: the text goes back in the box it came from, after anything typed there.
          toBox(commentDraft, words);
        } else if (target.last) {
          // Sent again it lands where it was: the newest comment there.
          showUndoToast("Comment withdrawn.", () => void queueComment({ source: sourceKey(source), issueId, identifier: target.identifier, parentId: result.parentId, content: words, draftKey: commentDraft }));
        } else toast.show("Comment withdrawn.");
        return result.outcome;
      }
      const note = queuedNote(result.outcome, result.agentName);
      if (note) shared.notes.set(result.commentId ?? comment.id, note);
      return result.outcome;
    } catch (error) {
      // An answer that didn't come: show the chat as it is now.
      if (target.chatId) {
        void queryClient.invalidateQueries({ queryKey: qk("chat", target.chatId) });
        void queryClient.invalidateQueries({ queryKey: qk("chats") });
      }
      toast.error((error as Error).message);
      return null;
    } finally {
      shared.busy.delete(comment.id);
      changed();
    }
  };
}

// ---- The buttons --------------------------------------------------------------------------------

// Pencil, up arrow, cross, in Paseo's order, at the end of the "Queued · …" line: 24 drawn, 44 to
// tap on a phone (tap-target.tsx), 20 apart so the tap boxes don't overlap.
export function QueuedButtons({ theme, target, compact }: { theme: PluginTheme; target: QueuedTarget; compact: boolean }) {
  const colors = paletteOf(theme);
  const act = useQueuedAction();
  const source = useSource();
  const { busy } = useQueuedState(target.comment.id);
  const [confirming, setConfirming] = useState(false);
  const { actions } = target;
  const chat = Boolean(target.chatId);
  const noun = chat ? "message" : "comment";
  // A chat message's Edit opens its text in the chat's editor (QueuedChatEditor).
  const openEdit = () => {
    const key = chatEditKey(sourceKey(source), target.issueId);
    writeDraft(key, splitPage(target.comment.content)[1]);
    writeDraft(`${key}#open`, target.comment.id);
  };
  const gap = compact ? 20 : space[1];
  // On a phone the row starts under the line's clock (the tap box's pull reaches past it).
  const button = (label: string, icon: string, onPress: () => void, testID: string, first: boolean) => (
    <View testID={testID} style={{ marginLeft: first ? (compact ? 0 : gap) : gap }}>
      <TapTarget size={24} label={label} disabled={busy} state={busy ? { disabled: true, busy: true } : undefined} onPress={onPress} face={(pressed) => ({ borderRadius: radii.sm, backgroundColor: pressed ? colors.pressed : "transparent", opacity: busy ? 0.4 : 1 })}>
        <Icon name={icon} size={iconSize.sm} color={colors.textMuted} />
      </TapTarget>
    </View>
  );
  return (
    <View style={{ flexDirection: "row", alignItems: "center" }}>
      {actions.edit ? button(`Edit queued ${noun}`, "Pencil", () => (chat ? openEdit() : void act(target, "edit")), "queued-edit", true) : null}
      {actions.steer ? button(chat ? "Send to the current reply now" : "Send to the current run now", "ArrowUp", () => void act(target, "steer"), "queued-steer", !actions.edit) : null}
      {actions.cancel ? button(`Cancel queued ${noun}`, "X", () => (target.last ? void act(target, "cancel") : setConfirming(true)), "queued-cancel", !actions.edit && !actions.steer) : null}
      <Modal title={`Withdraw this ${noun}?`} open={confirming} onOpenChange={(next) => !next && setConfirming(false)}>
        <Modal.Content>
          <Text style={{ ...font.body, color: colors.text }}>
            {chat
              ? `${actions.agentName} won't get it. Messages came after it, so sending it again would put it at the end.`
              : `${actions.agentName} won't get it, and it is removed from the thread. Comments came after it, so sending it again would put it at the end.`}
          </Text>
          <ConfirmButtons
            theme={theme}
            compact={compact}
            cancel={{ label: "Keep it", onPress: () => setConfirming(false) }}
            confirm={{ label: "Withdraw", accessibilityLabel: `Confirm withdraw ${noun}`, destructive: true, disabled: busy, onPress: () => { setConfirming(false); void act(target, "cancel"); } }}
          />
        </Modal.Content>
      </Modal>
    </View>
  );
}

// A chat message's Edit: its text in a dialog, changed where it waits. One per chat, outside the
// message's buttons, so the dialog and its text outlive the message's row; which message it edits
// and the text are kept in the draft store, so a layout flip (rotation) finds it as it was.
export function chatEditKey(source: string, lane: string): string {
  return `queued-edit:${source}:${lane}`;
}

// `target` finds a message still waiting (null once it went to the agent, went away, or, on
// Multica, has a newer one behind it: an edit can't keep its place then). When that happens with
// the dialog open, the dialog closes and its text, if changed, goes to the message box after
// anything typed there: an unfinished edit is never lost, and nothing is sent.
export function QueuedChatEditor({ theme, compact, lane, loaded, target }: { theme: PluginTheme; compact: boolean; lane: string; loaded: boolean; target(messageId: string): QueuedTarget | null }) {
  const source = useSource();
  const key = chatEditKey(sourceKey(source), lane);
  const messageId = useDraft(`${key}#open`).text;
  const current = messageId ? target(messageId) : null;
  const { busy } = useQueuedState(messageId);
  const toast = useToast();
  // A save in flight answers for itself (useQueuedAction puts the text in the box if it has to).
  const [saving, setSaving] = useState(false);
  const last = useRef<QueuedTarget | null>(null);
  const original = useRef<{ id: string; words: string } | null>(null);
  if (current?.actions.edit) last.current = current;
  if (current && original.current?.id !== messageId) original.current = { id: messageId, words: splitPage(current.comment.content)[1] };
  const gone = Boolean(messageId) && loaded && (!current || !current.actions.edit) && !busy && !saving;
  useEffect(() => {
    if (!gone) return;
    const text = readDraft<string>(key) ?? "";
    const words = original.current?.id === messageId ? original.current.words : null;
    close(key);
    if (text.trim() && text.trim() !== words?.trim()) {
      toBox(ticketDraftPrefix(sourceKey(source), lane), text);
      toast.show(current ? "A newer message arrived, so it can't be changed in place. Your edit is in the message box." : `It went to ${last.current?.actions.agentName ?? "the agent"} before you saved. Your edit is in the message box.`);
    }
  }, [gone]); // eslint-disable-line react-hooks/exhaustive-deps
  const shown = current?.actions.edit ? current : saving && last.current?.comment.id === messageId ? last.current : null;
  if (!messageId || !shown) return null;
  return <EditQueuedMessage theme={theme} compact={compact} target={shown} draftKey={key} busy={busy || saving} onSaving={setSaving} />;
}

function close(key: string) {
  writeDraft(`${key}#open`, "");
  writeDraft(key, "");
}

function EditQueuedMessage({ theme, compact, target, draftKey, busy, onSaving }: { theme: PluginTheme; compact: boolean; target: QueuedTarget; draftKey: string; busy: boolean; onSaving(saving: boolean): void }) {
  const colors = paletteOf(theme);
  const draft = useDraft(draftKey);
  const act = useQueuedAction();
  // The page the message went with stays; the words after it are what you edit.
  const [page, words] = splitPage(target.comment.content);
  const text = draft.text;
  const unchanged = text.trim() === words.trim();
  // Open with its text until the host answers, and locked meanwhile (what's typed then would be lost
  // with the dialog): an edit that failed stays to try again; one that found the message gone in has
  // its text put in the message box (useQueuedAction).
  const save = async () => {
    const next = draft.latest();
    if (!next.trim() || busy) return;
    if (next.trim() === words.trim()) return close(draftKey);
    onSaving(true);
    const outcome = await act(target, "edit", page + next);
    if (outcome) close(draftKey);
    onSaving(false);
  };
  return (
    <Modal title="Edit queued message" open onOpenChange={(next) => !next && !busy && close(draftKey)}>
      <Modal.Content>
        <TextInput accessibilityLabel="Queued message" value={text} editable={!busy} onChangeText={(next) => !busy && draft.setText(next)} onSend={() => void save()} canSend={Boolean(text.trim()) && !unchanged && !busy} multiline autoFocus style={{ minHeight: 80, maxHeight: 240, color: colors.text, ...font.body }} />
        <ConfirmButtons theme={theme} compact={compact} cancel={{ label: "Cancel", accessibilityLabel: "Keep the queued message as it is", disabled: busy, onPress: () => !busy && close(draftKey) }} confirm={{ label: busy ? "Saving…" : "Save", accessibilityLabel: "Save queued message", disabled: busy || !text.trim() || unchanged, onPress: () => void save() }} />
      </Modal.Content>
    </Modal>
  );
}

// The line after the arrow, under the comment, until the page is left.
export function QueuedNote({ theme, text }: { theme: PluginTheme; text: string }) {
  const colors = paletteOf(theme);
  return (
    <View accessibilityLabel={text} accessibilityLiveRegion="polite" style={{ flexDirection: "row", alignItems: "center", gap: space[1.5], marginTop: space[0.5] }}>
      <Icon name={text === "Added to the current run" ? "CornerDownRight" : "Info"} size={iconSize.sm} color={colors.textMuted} />
      <Text style={{ flex: 1, color: colors.textMuted, ...font.caption }}>{text}</Text>
    </View>
  );
}
