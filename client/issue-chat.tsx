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
        style={{ marginLeft: reply ? 16 : 0, paddingLeft: reply ? 10 : 0, borderLeftWidth: reply ? 2 : 0, borderLeftColor: colors.border, gap: 2 }}>
        <Text style={{ color: comment.authorIsAgent ? colors.accent : colors.foreground, fontWeight: "600" }}>
          {comment.authorName}
          <Text style={{ color: colors.foregroundMuted, fontWeight: "400" }}> · {formatTime(comment.createdAt)}</Text>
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
    <View style={{ gap: 12 }}>
      <Text style={{ color: colors.foreground, fontWeight: "600" }}>Conversation</Text>
      {comments.isPending && <Loading />}
      {comments.error && <Text style={{ color: colors.statusDanger }}>{comments.error.message}</Text>}
      {data?.threads.length === 0 && <Text style={{ color: colors.foregroundMuted }}>No comments yet.</Text>}
      {data?.threads.map((thread) => (
        <View key={thread.root.id} style={{ padding: 10, borderRadius: 8, backgroundColor: colors.surface1, gap: 10 }}>
          <CommentView comment={thread.root} reply={false} />
          {thread.replies.map((reply) => (
            <CommentView key={reply.id} comment={reply} reply />
          ))}
          <Pressable accessibilityRole="button" onPress={() => replyTo(thread.root)}>
            <Text style={{ color: colors.accent }}>Reply</Text>
          </Pressable>
        </View>
      ))}

      {data && data.workingAgents.length > 0 && (
        <Text style={{ color: colors.statusSuccess }}>{data.workingAgents.join(", ")} working on this now</Text>
      )}

      {pending.map((entry) => (
        <View key={entry.id} style={{ padding: 10, borderRadius: 8, borderWidth: 1, borderStyle: "dashed", borderColor: entry.status === "failed" ? colors.statusDanger : colors.border, backgroundColor: colors.surface1 }}>
          <PendingComment theme={theme} entry={entry} all={outbox} small={false} />
        </View>
      ))}

      <View style={{ gap: 8, padding: 10, borderRadius: 8, borderWidth: 1, borderColor: colors.border }}>
        {replyTarget && (
          <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
            <Text numberOfLines={1} style={{ flex: 1, color: colors.foregroundMuted }}>
              Replying to {replyTarget.authorName}
            </Text>
            <Pressable accessibilityRole="button" onPress={() => setReplyTarget(null)}>
              <Text style={{ color: colors.accent }}>Cancel</Text>
            </Pressable>
          </View>
        )}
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
                style={{ paddingHorizontal: 10, paddingVertical: 6, borderRadius: 999, backgroundColor: colors.surface2 }}
              >
                <Text style={{ color: colors.foreground }}>@{agent.name}</Text>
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
          style={{ minHeight: 72, color: colors.foreground, textAlignVertical: "top" }}
        />
        <View style={{ flexDirection: "row", alignItems: "center", gap: 12 }}>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Mention an agent"
            onPress={() => {
              setDraft(`${draft}${draft && !/\s$/.test(draft) ? " " : ""}@`);
              inputRef.current?.focus();
            }}
          >
            <Text style={{ color: colors.accent }}>@ Agent</Text>
          </Pressable>
          <View style={{ flex: 1 }} />
          <Pressable
            accessibilityRole="button"
            accessibilityState={{ disabled: !canSend }}
            disabled={!canSend}
            onPress={submit}
            style={{ paddingHorizontal: 14, paddingVertical: 8, borderRadius: 6, backgroundColor: canSend ? colors.accent : colors.surface2 }}
          >
            <Text style={{ color: canSend ? colors.accentForeground : colors.foregroundMuted }}>Send</Text>
          </Pressable>
        </View>
      </View>
    </View>
  );
}
