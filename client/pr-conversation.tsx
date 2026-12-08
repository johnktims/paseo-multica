// The Conversation tab: description, reviews and comments in time order, and a comment box.
import type { PluginTheme } from "@getpaseo/plugin";
import { useKey, useRpc } from "./source";
import { Markdown, useToast } from "@getpaseo/plugin/client/ui";
import { useQueryClient } from "@tanstack/react-query";
import { useRef, useState, type ReactNode } from "react";
import { Platform, Text, View } from "react-native";
import { addCommentRpc, type PrPage } from "../shared/contracts";
import { availability } from "../shared/pr-rules";
import { TextInput } from "./keyboard";
import { dismissableReviewIds } from "./pr-action-logic";
import { DismissReview } from "./pr-actions";
import { isSendShortcut } from "./pr-composer";
import { Button, Pill, usePrOp } from "./pr-ui";
import { timeAgo } from "./format";
import { sendInBackground } from "./session";
import { SendGuard } from "./send-guard";

const REVIEW_LABEL: Record<string, string> = { APPROVED: "approved", CHANGES_REQUESTED: "requested changes", COMMENTED: "reviewed", DISMISSED: "review dismissed" };

export function timeline(page: PrPage) {
  return [
    ...page.reviews.filter((r) => r.body || r.state !== "COMMENTED").map((r) => ({ id: r.id, author: r.author, body: r.body, at: r.at, review: r.state })),
    ...page.comments.map((c) => ({ id: c.id, author: c.author, body: c.body, at: c.at, review: null as string | null })),
  ].sort((a, b) => a.at.localeCompare(b.at));
}

// Posts to the Multica ticket, so it reaches the agent working on it.
export function useTellAgent(issueId: string | null, prUrl: string) {
  const postComment = useRpc(addCommentRpc);
  const qk = useKey();
  const queryClient = useQueryClient();
  const toast = useToast();
  return (text: string) => {
    if (!issueId) return;
    const content = `About ${prUrl}:\n\n${text.trim()}`;
    sendInBackground(
      { issueId, content, parentId: null, parentAuthor: null },
      () => postComment({ issueId, content, parentId: null }),
      (message) => toast.error(`Couldn't send to the agent: ${message}`),
      () => void queryClient.invalidateQueries({ queryKey: qk("comments", issueId) }),
    );
  };
}

// Posts a top-level PR comment and, on a ticket's PR, sends the same text to the ticket's agent: one
// action, so the agent picks the feedback up and pushes.
// `guard` is shared with any other send from the same box, so only one post is ever in flight.
export function useCommentAndTell(page: PrPage, issueId: string | null, guard?: SendGuard) {
  const op = usePrOp(page.pr.repo, page.pr.number);
  const tellAgent = useTellAgent(issueId, page.pr.url);
  const own = useRef(new SendGuard()).current;
  const gate = guard ?? own;
  return {
    // Its own post is in flight.
    posting: op.isPending,
    // Any post from the box is in flight.
    pending: op.isPending || gate.busy,
    send(text: string, done: { onSuccess(): void; onError(): void }) {
      const body = text.trim();
      if (!body || !gate.start()) return;
      op.mutate(
        { kind: "comment", body },
        {
          onSuccess: () => {
            if (issueId) tellAgent(body);
            done.onSuccess();
          },
          onError: done.onError,
          onSettled: () => gate.finish(),
        },
      );
    },
  };
}

// Rapid review's quick comment, under the PR header on every tab.
export function QuickSend({ theme, page, issueId, compact, onSent, onClose }: { theme: PluginTheme; page: PrPage; issueId: string | null; compact: boolean; onSent(): void; onClose(): void }) {
  const { colors } = theme;
  const [body, setBody] = useState("");
  const both = useCommentAndTell(page, issueId);
  const verdict = availability(page).comment;
  const send = () => both.send(body, { onSuccess: () => { setBody(""); onSent(); }, onError: () => setBody(body) });
  return (
    // A phone stacks the buttons under the field, so the field gets the full width.
    <View style={{ flexDirection: compact ? "column" : "row", alignItems: compact ? "stretch" : "flex-end", gap: 8, paddingHorizontal: compact ? 12 : 24, paddingVertical: 8, borderBottomWidth: 1, borderBottomColor: colors.border, backgroundColor: colors.surface1 }}>
      <TextInput
        accessibilityLabel="Quick comment"
        placeholder={verdict.ok ? (issueId ? "Comment on the PR and tell the agent" : "Comment on the PR") : (verdict.reason ?? "")}
        placeholderTextColor={colors.foregroundMuted}
        editable={verdict.ok}
        autoFocus
        value={body}
        onChangeText={setBody}
        onKeyPress={(event) => {
          if (Platform.OS === "web" && isSendShortcut(event) && body.trim() && !both.pending) send();
        }}
        multiline
        style={{ flex: compact ? undefined : 1, minHeight: 40, maxHeight: 140, color: colors.foreground, textAlignVertical: "top", borderWidth: 1, borderColor: colors.border, borderRadius: 6, padding: 8, backgroundColor: colors.surface0 }}
      />
      <View style={{ flexDirection: "row", justifyContent: "flex-end", gap: 8 }}>
        <Button theme={theme} small={!compact} label="Cancel" accessibilityLabel="Close quick comment" onPress={onClose} />
        <Button theme={theme} small={!compact} tone="primary" label={both.posting ? "Sending…" : "Send"} accessibilityLabel={issueId ? "Send to the PR and the agent" : "Send to the PR"} disabled={!body.trim() || both.pending || !verdict.ok} onPress={send} />
      </View>
    </View>
  );
}

export function PrConversation({ theme, page, issueId, mergeBox, onQuickSent }: { theme: PluginTheme; page: PrPage; issueId: string | null; mergeBox?: ReactNode; onQuickSent?(): void }) {
  const { colors } = theme;
  const [body, setBody] = useState("");
  const op = usePrOp(page.pr.repo, page.pr.number);
  const tellAgent = useTellAgent(issueId, page.pr.url);
  const toast = useToast();
  const verdict = availability(page).comment;
  const items = timeline(page);
  const dismissable = dismissableReviewIds(page);
  const pill = (state: string) =>
    state === "APPROVED" ? colors.statusSuccess : state === "CHANGES_REQUESTED" ? colors.statusDanger : colors.foregroundMuted;
  // "Comment", "Comment and tell the agent" and the shortcut share one guard: one post at a time.
  const guard = useRef(new SendGuard()).current;
  const both = useCommentAndTell(page, issueId, guard);
  const busy = op.isPending || both.pending;
  const post = () => {
    const text = body;
    if (!text.trim() || !guard.start()) return;
    op.mutate({ kind: "comment", body: text }, { onSuccess: () => setBody(""), onError: () => setBody(text), onSettled: () => guard.finish() });
  };
  const postBoth = () => {
    const text = body;
    both.send(text, { onSuccess: () => { setBody(""); onQuickSent?.(); }, onError: () => setBody(text) });
  };
  return (
    <View style={{ gap: 12 }}>
      <View style={{ padding: 12, borderRadius: 8, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.surface1, gap: 6 }}>
        <Text style={{ color: colors.foregroundMuted, fontSize: 12 }}>
          <Text style={{ color: colors.foreground, fontWeight: "600" }}>{page.pr.author}</Text> opened {timeAgo(page.pr.createdAt, { ago: true })}
        </Text>
        {page.pr.body ? <Markdown>{page.pr.body}</Markdown> : <Text style={{ color: colors.foregroundMuted }}>No description.</Text>}
      </View>
      {items.map((item) => (
        <View key={item.id} style={{ padding: 12, borderRadius: 8, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.surface1, gap: 6 }}>
          <View style={{ flexDirection: "row", alignItems: "center", gap: 6, flexWrap: "wrap" }}>
            <Text style={{ color: colors.foreground, fontWeight: "600" }}>{item.author}</Text>
            {item.review ? <Pill theme={theme} label={REVIEW_LABEL[item.review] ?? item.review.toLowerCase()} color={pill(item.review)} /> : null}
            <Text style={{ color: colors.foregroundMuted, fontSize: 12 }}>{timeAgo(item.at)}</Text>
          </View>
          {item.body ? <Markdown>{item.body}</Markdown> : null}
          {item.review && dismissable.has(item.id) && page.pr.state === "OPEN" ? <DismissReview theme={theme} page={page} reviewId={item.id} author={item.author} /> : null}
        </View>
      ))}
      {mergeBox}
      <View style={{ gap: 8 }}>
        <TextInput
          accessibilityLabel="Comment on the pull request"
          placeholder={verdict.ok ? "Leave a comment" : (verdict.reason ?? "")}
          placeholderTextColor={colors.foregroundMuted}
          editable={verdict.ok}
          value={body}
          onChangeText={setBody}
          onKeyPress={(event) => {
            if (Platform.OS === "web" && isSendShortcut(event) && body.trim() && !busy) (issueId ? postBoth() : post());
          }}
          multiline
          style={{ minHeight: 80, color: colors.foreground, textAlignVertical: "top", borderWidth: 1, borderColor: colors.border, borderRadius: 6, padding: 8, backgroundColor: colors.surface0 }}
        />
        <View style={{ flexDirection: "row", justifyContent: "flex-end", gap: 8, flexWrap: "wrap" }}>
          {issueId && (
            <Button
              theme={theme}
              label="Tell the agent"
              accessibilityLabel="Send this to the ticket's agent"
              disabled={!body.trim() || busy}
              onPress={() => {
                tellAgent(body);
                toast.show("Sent to the ticket's agent.");
                setBody("");
              }}
            />
          )}
          <Button theme={theme} tone={issueId ? "plain" : "primary"} label={op.isPending ? "Posting…" : "Comment"} accessibilityLabel="Post comment" disabled={!body.trim() || busy || !verdict.ok} onPress={post} />
          {issueId && (
            <Button
              theme={theme}
              tone="primary"
              label={both.posting ? "Sending…" : "Comment and tell the agent"}
              accessibilityLabel="Post comment and tell the agent"
              disabled={!body.trim() || busy || !verdict.ok}
              onPress={postBoth}
            />
          )}
        </View>
      </View>
    </View>
  );
}
