// Edit, the up arrow and Cancel on a comment of yours still waiting behind an agent's run (issue
// #188), as Paseo's composer queue has them on a queued message: Edit takes it back and puts its
// text in the comment box, the arrow sends it into the running turn now, Cancel takes it back so
// the agent never gets it. Each is one call to the comment's host (server/queued-comment.ts, or
// Paseo's own queue on a local connection), so a phone closed straight after the tap changes
// nothing. The comment otherwise looks like any other; its "Queued · …" line is the only sign it
// waits, and the buttons sit at the end of that line. Afterwards the comment says once, quietly,
// what happened (shared/queued-comment.ts queuedNote).
import type { PluginTheme } from "@getpaseo/plugin";
import { Icon, useToast } from "@getpaseo/plugin/client/ui";
import { useQueryClient } from "@tanstack/react-query";
import { useState, useSyncExternalStore } from "react";
import { Text, View } from "react-native";
import { queuedCommentRpc, type Comment, type QueuedOutcome } from "../shared/contracts";
import { queuedNote, type QueuedActions } from "../shared/queued-comment";
import { readDraft, requestDraftFocus, ticketDraftPrefix, writeDraft } from "./drafts";
import { Modal } from "./modal";
import { queueComment } from "./outbox-store";
import { ConfirmButtons } from "./pr-ui";
import { useKey, useRpc, useSource } from "./source";
import { sourceKey } from "./source-key";
import { TapTarget } from "./tap-target";
import { showUndoToast } from "./undo-toast";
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
}

// Runs one of the three on the comment's host. Shared by the buttons and the desktop key.
export function useQueuedAction(): (target: QueuedTarget, action: QueuedAction) => Promise<QueuedOutcome | null> {
  const call = useRpc(queuedCommentRpc);
  const source = useSource();
  const qk = useKey();
  const queryClient = useQueryClient();
  const toast = useToast();
  return async (target, action) => {
    const { comment, actions, issueId } = target;
    const shared = store();
    if (shared.busy.has(comment.id)) return null;
    shared.busy.add(comment.id);
    changed();
    try {
      const result = await call({ issueId, commentId: comment.id, runId: actions.runId, action: action === "steer" ? "steer" : "withdraw" });
      for (const key of ["activity", "comments", "issue"]) void queryClient.invalidateQueries({ queryKey: qk(key, issueId) });
      void queryClient.invalidateQueries({ queryKey: qk("issues") });
      if (result.outcome === "withdrawn") {
        const draftKey = ticketDraftPrefix(sourceKey(source), issueId) + (result.parentId ?? "");
        const text = result.content ?? comment.content;
        if (action === "edit") {
          // As Paseo's Edit: the text goes back in the box it came from, after anything typed there.
          const typed = readDraft<string>(draftKey) ?? "";
          writeDraft(draftKey, typed.trim() ? `${typed.replace(/\s+$/, "")}\n\n${text}` : text);
          requestDraftFocus(draftKey);
        } else if (target.last) {
          // Sent again it lands where it was: the newest comment there.
          showUndoToast("Comment withdrawn.", () => void queueComment({ source: sourceKey(source), issueId, identifier: target.identifier, parentId: result.parentId, content: text, draftKey }));
        } else toast.show("Comment withdrawn.");
        return result.outcome;
      }
      const note = queuedNote(result.outcome, result.agentName);
      if (note) shared.notes.set(result.commentId ?? comment.id, note);
      return result.outcome;
    } catch (error) {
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
  const { busy } = useQueuedState(target.comment.id);
  const [confirming, setConfirming] = useState(false);
  const { actions } = target;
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
      {actions.edit ? button("Edit queued comment", "Pencil", () => void act(target, "edit"), "queued-edit", true) : null}
      {actions.steer ? button("Send to the current run now", "ArrowUp", () => void act(target, "steer"), "queued-steer", !actions.edit) : null}
      {actions.cancel ? button("Cancel queued comment", "X", () => (target.last ? void act(target, "cancel") : setConfirming(true)), "queued-cancel", !actions.edit && !actions.steer) : null}
      <Modal title="Withdraw this comment?" open={confirming} onOpenChange={(next) => !next && setConfirming(false)}>
        <Modal.Content>
          <Text style={{ ...font.body, color: colors.text }}>{`${actions.agentName} won't get it, and it is removed from the thread. Comments came after it, so sending it again would put it at the end.`}</Text>
          <ConfirmButtons
            theme={theme}
            compact={compact}
            cancel={{ label: "Keep it", onPress: () => setConfirming(false) }}
            confirm={{ label: "Withdraw", accessibilityLabel: "Confirm withdraw comment", destructive: true, disabled: busy, onPress: () => { setConfirming(false); void act(target, "cancel"); } }}
          />
        </Modal.Content>
      </Modal>
    </View>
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
