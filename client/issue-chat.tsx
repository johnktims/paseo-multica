import type { PluginTheme } from "@getpaseo/plugin";
import { sourceKey, useRpc, useKey, useSource } from "./source";
import { ticketDraftPrefix } from "./drafts";
import { Loading, Markdown } from "@getpaseo/plugin/client/ui";
import { useQuery } from "@tanstack/react-query";
import { useDraft } from "./use-draft";
import { entriesFor } from "./outbox";
import { queueComment, useOutboxEntries } from "./outbox-store";
import { PendingComment } from "./outbox-view";
import { useRef, useState } from "react";
import { Keyboard, Pressable, Text, View, type EmitterSubscription, type TextInput as NativeTextInput } from "react-native";
import { TextInput } from "./keyboard";
import { commentsRpc, type Comment } from "../shared/contracts";
import { applyMention, mentionQuery, mentionSuggestions } from "./mention";
import { newestCommentId } from "./newest";
import { formatTime } from "./format";
import { useLiveUpdates } from "./live";
import { buttonBox, buttonLabel, font, radii, space, weight } from "./tokens";
import { useCompactKeys } from "./shortcut-runtime";

// Without the live stream: poll, faster while an agent works on the ticket.
const ACTIVE_REFRESH_MS = 5_000;
const IDLE_REFRESH_MS = 30_000;
// With it: comments are not in the watcher's snapshot, so while an agent works on this ticket and
// its conversation is open, keep a slower refetch. Otherwise `issue:<id>` and inbox topics refresh it.
const LIVE_ACTIVE_REFRESH_MS = 10_000;

// What the queue view does after a send: move on to the next ticket.
export interface BackgroundSending {
  sent(): void;
}

interface IssueChatProps {
  theme: PluginTheme;
  issueId: string;
  onRevealComposer(): void;
  onScrollToView(target: View): void;
  background?: BackgroundSending;
}

export function IssueChat({ theme, issueId, onRevealComposer, onScrollToView, background }: IssueChatProps) {
  const compact = useCompactKeys();
  const qk = useKey();
  const { colors } = theme;
  const getComments = useRpc(commentsRpc);
  const source = sourceKey(useSource());
  // The text survives leaving the ticket (drafts.ts).
  const draftKey = ticketDraftPrefix(source, issueId) + "chat";
  const { text: draft, setText: setDraft, latest } = useDraft(draftKey);
  const [replyTarget, setReplyTarget] = useState<{ id: string; authorName: string } | null>(null);
  const outbox = useOutboxEntries();
  const inputRef = useRef<NativeTextInput>(null);
  const keyboardShown = useRef<EmitterSubscription | null>(null);
  const newestRef = useRef<View>(null);
  const scrolledToNewest = useRef(false);

  function scrollToNewestOnce() {
    if (scrolledToNewest.current || !newestRef.current) return;
    scrolledToNewest.current = true;
    onScrollToView(newestRef.current);
  }

  function startRevealingComposer() {
    onRevealComposer();
    keyboardShown.current?.remove();
    keyboardShown.current = Keyboard.addListener("keyboardDidShow", () => {
      if (inputRef.current?.isFocused()) onRevealComposer();
      else stopRevealingComposer();
    });
  }

  function stopRevealingComposer() {
    keyboardShown.current?.remove();
    keyboardShown.current = null;
  }

  function replyTo(comment: Comment) {
    setReplyTarget(comment);
    inputRef.current?.focus();
    onRevealComposer();
  }

  const { live } = useLiveUpdates();
  const queryKey = qk("comments", issueId);
  const comments = useQuery({
    queryKey,
    queryFn: () => getComments({ issueId }),
    refetchInterval: (query) => {
      const working = (query.state.data?.workingAgents.length ?? 0) > 0;
      if (live) return working ? LIVE_ACTIVE_REFRESH_MS : false;
      return working ? ACTIVE_REFRESH_MS : IDLE_REFRESH_MS;
    },
  });
  // Through the device's outbox (client/outbox.ts): the box clears at once, the comment shows below
  // as it goes out, and a failed one waits there with Retry.
  function submit() {
    const content = latest();
    if (!content.trim()) return;
    setDraft("");
    setReplyTarget(null);
    queueComment({ source, issueId, identifier: null, parentId: replyTarget?.id ?? null, content, draftKey });
    background?.sent();
  }

  function CommentView({ comment, reply }: { comment: Comment; reply: boolean }) {
    const newest = comment.id === newestId;
    return (
      <View
        ref={newest ? newestRef : undefined}
        onLayout={newest ? scrollToNewestOnce : undefined}
        style={{ marginLeft: reply ? space[4] : 0, paddingLeft: reply ? space[2.5] : 0, borderLeftWidth: reply ? 2 : 0, borderLeftColor: colors.border, gap: space[0.5] }}>
        <Text style={{ ...font.body, color: comment.authorIsAgent ? colors.accent : colors.foreground, fontWeight: weight.semibold }}>
          {comment.authorName}
          <Text style={{ color: colors.foregroundMuted, fontWeight: weight.regular }}> · {formatTime(comment.createdAt)}</Text>
        </Text>
        <Markdown>{comment.content}</Markdown>
      </View>
    );
  }

  const data = comments.data;
  const newestId = data ? newestCommentId(data.threads) : null;
  const canSend = draft.trim().length > 0;
  const knownIds = new Set((data?.threads ?? []).flatMap((thread) => [thread.root.id, ...thread.replies.map((reply) => reply.id)]));
  const pending = entriesFor(outbox, source, issueId).filter((entry) => !knownIds.has(entry.commentId ?? ""));
  const query = mentionQuery(draft);
  const suggestions = query !== null && data ? mentionSuggestions(data.agents, query) : [];

  return (
    <View style={{ gap: space[3] }}>
      <Text style={{ ...font.body, color: colors.foreground, fontWeight: weight.semibold }}>Conversation</Text>
      {comments.isPending && <Loading />}
      {comments.error && <Text style={{ ...font.body, color: colors.statusDanger }}>{comments.error.message}</Text>}
      {data?.threads.length === 0 && <Text style={{ ...font.body, color: colors.foregroundMuted }}>No comments yet.</Text>}
      {data?.threads.map((thread) => (
        <View key={thread.root.id} style={{ padding: space[2.5], borderRadius: radii.lg, backgroundColor: colors.surface1, gap: space[2.5] }}>
          <CommentView comment={thread.root} reply={false} />
          {thread.replies.map((reply) => (
            <CommentView key={reply.id} comment={reply} reply />
          ))}
          <Pressable accessibilityRole="button" onPress={() => replyTo(thread.root)}>
            <Text style={{ ...font.body, color: colors.accent }}>Reply</Text>
          </Pressable>
        </View>
      ))}

      {data && data.workingAgents.length > 0 && (
        <Text style={{ ...font.body, color: colors.statusSuccess }}>{data.workingAgents.join(", ")} working on this now</Text>
      )}

      {pending.map((entry) => (
        <View key={entry.id} style={{ padding: space[2.5], borderRadius: radii.lg, borderWidth: 1, borderStyle: "dashed", borderColor: entry.status === "failed" ? colors.statusDanger : colors.border, backgroundColor: colors.surface1 }}>
          <PendingComment theme={theme} entry={entry} all={outbox} small={false} />
        </View>
      ))}

      <View style={{ gap: space[2], padding: space[2.5], borderRadius: radii.lg, borderWidth: 1, borderColor: colors.border }}>
        {replyTarget && (
          <View style={{ flexDirection: "row", alignItems: "center", gap: space[2] }}>
            <Text numberOfLines={1} style={{ ...font.body, flex: 1, color: colors.foregroundMuted }}>
              Replying to {replyTarget.authorName}
            </Text>
            <Pressable accessibilityRole="button" onPress={() => setReplyTarget(null)}>
              <Text style={{ ...font.body, color: colors.accent }}>Cancel</Text>
            </Pressable>
          </View>
        )}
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
                style={{ paddingHorizontal: space[2.5], paddingVertical: space[1.5], borderRadius: radii.full, backgroundColor: colors.surface2 }}
              >
                <Text style={{ ...font.body, color: colors.foreground }}>@{agent.name}</Text>
              </Pressable>
            ))}
          </View>
        )}
        <TextInput
          ref={inputRef}
          accessibilityLabel={replyTarget ? "Reply" : "Comment"}
          placeholder={replyTarget ? "Leave a reply..." : "Leave a comment..."}
          onFocus={startRevealingComposer}
          onBlur={stopRevealingComposer}
          placeholderTextColor={colors.foregroundMuted}
          value={draft}
          onChangeText={setDraft}
          onSend={submit}
          canSend={canSend}
          multiline
          style={{ ...font.body, minHeight: 72, color: colors.foreground, textAlignVertical: "top" }}
        />
        <View style={{ flexDirection: "row", alignItems: "center", gap: space[3] }}>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Mention an agent"
            onPress={() => {
              setDraft(`${draft}${draft && !/\s$/.test(draft) ? " " : ""}@`);
              inputRef.current?.focus();
            }}
          >
            <Text style={{ ...font.body, color: colors.accent }}>@ Agent</Text>
          </Pressable>
          <View style={{ flex: 1 }} />
          <Pressable
            accessibilityRole="button"
            accessibilityState={{ disabled: !canSend }}
            disabled={!canSend}
            onPress={submit}
            style={{ ...buttonBox(compact), backgroundColor: canSend ? colors.accent : colors.surface2 }}
          >
            <Text style={{ ...buttonLabel, color: canSend ? colors.accentForeground : colors.foregroundMuted }}>Send</Text>
          </Pressable>
        </View>
      </View>
    </View>
  );
}
