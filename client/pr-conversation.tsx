// The Conversation tab: description, reviews and comments in time order, and a comment box.
import type { PluginTheme } from "@getpaseo/plugin";
import { sourceKey, useKey, useSource } from "./source";
import { usePlaceRef } from "./kept-scroll";
import { useToast } from "@getpaseo/plugin/client/ui";
import { useQueryClient } from "@tanstack/react-query";
import { useRef, type ReactNode } from "react";
import { Text, View } from "react-native";
import type { PrPage } from "../shared/contracts";
import { prDraftKey } from "./drafts";
import { queueComment, useOutboxEntries } from "./outbox-store";
import { OutboxStatus } from "./outbox-view";
import { useDraft } from "./use-draft";
import { availability } from "../shared/pr-rules";
import { TextInput } from "./keyboard";
import { dismissableReviewIds } from "./pr-action-logic";
import { DismissReview } from "./pr-actions";
import { Button, Pill, usePrOp } from "./pr-ui";
import { timeAgo } from "./format";
import { SendGuard } from "./send-guard";
import { font, radii, space, weight } from "./tokens";
import { paletteOf } from "./palette";
import { LinkedMarkdown } from "./link-chips";

const REVIEW_LABEL: Record<string, string> = { APPROVED: "approved", CHANGES_REQUESTED: "requested changes", COMMENTED: "reviewed", DISMISSED: "review dismissed" };

export function timeline(page: PrPage) {
  return [
    ...page.reviews.filter((r) => r.body || r.state !== "COMMENTED").map((r) => ({ id: r.id, author: r.author, body: r.body, at: r.at, review: r.state })),
    ...page.comments.map((c) => ({ id: c.id, author: c.author, body: c.body, at: c.at, review: null as string | null })),
  ].sort((a, b) => (a.at ?? "").localeCompare(b.at ?? ""));
}

// Comments that go to the ticket (so they reach its agent) go through the device's outbox
// (client/outbox.ts): queued at once, sent in order, kept until Multica has them. "Comment and tell
// the agent" is one entry with two steps, the PR comment first; if one fails, the entry says which
// and Retry does only what is left.
export function useTellAgent(issueId: string | null, page: PrPage) {
  const source = sourceKey(useSource());
  const qk = useKey();
  const queryClient = useQueryClient();
  const identifier = queryClient.getQueryData<{ identifier?: string }>(qk("issue", issueId ?? ""))?.identifier ?? null;
  const base = prDraftKey(source, page.pr.repo, page.pr.number);
  return (text: string, options: { onPr: boolean; box: "comment" | "quick"; onSent?(): void }) => {
    if (!issueId || !text.trim()) return;
    const body = text.trim();
    queueComment(
      {
        source,
        issueId,
        identifier,
        parentId: null,
        content: `About ${page.pr.url}:\n\n${body}`,
        draftKey: `${base}:${options.box}`,
        pr: options.onPr ? { repo: page.pr.repo, number: page.pr.number, body } : null,
      },
      options.onSent,
    );
  };
}

// This pull request's entries in the outbox that aren't through yet, under its comment boxes.
export function PrOutbox({ theme, page, compact }: { theme: PluginTheme; page: PrPage; compact: boolean }) {
  const colors = paletteOf(theme);
  const all = useOutboxEntries();
  const mine = all.filter((entry) => entry.pr?.repo === page.pr.repo && entry.pr.number === page.pr.number && entry.status !== "sent");
  if (mine.length === 0) return null;
  return (
    <View style={{ gap: space[2], marginHorizontal: compact ? space[3] : space[6], marginVertical: space[1.5] }}>
      {mine.map((entry) => (
        <View key={entry.id} style={{ gap: space[1], padding: space[2.5], borderRadius: radii.lg, borderWidth: 1, borderStyle: "dashed", borderColor: entry.status === "failed" ? colors.danger : colors.border, backgroundColor: colors.surface }}>
          <Text numberOfLines={3} style={{ color: colors.text, ...font.label }}>
            {entry.pr?.body}
          </Text>
          <OutboxStatus theme={theme} entry={entry} all={all} />
        </View>
      ))}
    </View>
  );
}

// Rapid review's quick comment, under the PR header on every tab: posts on the PR and tells the
// ticket's agent. The box closes as soon as the comment is queued; `onSent` runs once both are done.
export function QuickSend({ theme, page, issueId, compact, onSent, onClose }: { theme: PluginTheme; page: PrPage; issueId: string; compact: boolean; onSent(): void; onClose(): void }) {
  const colors = paletteOf(theme);
  const source = sourceKey(useSource());
  const draft = useDraft(`${prDraftKey(source, page.pr.repo, page.pr.number)}:quick`);
  const tell = useTellAgent(issueId, page);
  const verdict = availability(page).comment;
  const send = () => {
    const text = draft.latest();
    if (!text.trim()) return;
    draft.setText("");
    tell(text, { onPr: true, box: "quick", onSent });
    onClose();
  };
  return (
    // A phone stacks the buttons under the field, so the field gets the full width.
    <View style={{ flexDirection: compact ? "column" : "row", alignItems: compact ? "stretch" : "flex-end", gap: space[2], paddingHorizontal: compact ? space[3] : space[6], paddingVertical: space[2], borderBottomWidth: 1, borderBottomColor: colors.divider, backgroundColor: colors.surface }}>
      <TextInput
        accessibilityLabel="Quick comment"
        placeholder={verdict.ok ? "Comment on the PR and tell the agent" : (verdict.reason ?? "")}
        placeholderTextColor={colors.textMuted}
        editable={verdict.ok}
        autoFocus
        value={draft.text}
        onChangeText={draft.setText}
        onSend={send}
        canSend={Boolean(draft.text.trim()) && verdict.ok}
        multiline
        style={{ ...font.body, flex: compact ? undefined : 1, minHeight: 40, maxHeight: 140, color: colors.text, textAlignVertical: "top", borderWidth: 1, borderColor: colors.inputBorder, borderRadius: radii.md, padding: space[2], backgroundColor: colors.input }}
      />
      <View style={{ flexDirection: "row", justifyContent: "flex-end", gap: space[2] }}>
        <Button theme={theme} small={!compact} label="Cancel" accessibilityLabel="Close quick comment" onPress={onClose} />
        <Button theme={theme} small={!compact} tone="primary" label="Send" accessibilityLabel="Send to the PR and the agent" disabled={!draft.text.trim() || !verdict.ok} shortcut="send" onPress={send} />
      </View>
    </View>
  );
}

export function PrConversation({ theme, page, issueId, mergeBox, onQuickSent }: { theme: PluginTheme; page: PrPage; issueId: string | null; mergeBox?: ReactNode; onQuickSent?(): void }) {
  const colors = paletteOf(theme);
  const source = sourceKey(useSource());
  const draft = useDraft(`${prDraftKey(source, page.pr.repo, page.pr.number)}:comment`);
  const body = draft.text;
  const setBody = draft.setText;
  const op = usePrOp(page.pr.repo, page.pr.number);
  const tell = useTellAgent(issueId, page);
  const toast = useToast();
  const verdict = availability(page).comment;
  const items = timeline(page);
  // Each card can be the place a rotation keeps (kept-scroll.tsx).
  const placeRef = usePlaceRef();
  const dismissable = dismissableReviewIds(page);
  const pill = (state: string) =>
    state === "APPROVED" ? colors.success : state === "CHANGES_REQUESTED" ? colors.danger : colors.textMuted;
  // "Comment" posts on the PR only, while you wait (the text stays if it fails): one at a time.
  const guard = useRef(new SendGuard()).current;
  const busy = op.isPending;
  const post = () => {
    const text = draft.latest();
    if (!text.trim() || !guard.start()) return;
    op.mutate({ kind: "comment", body: text }, { onSuccess: () => setBody(""), onSettled: () => guard.finish() });
  };
  // Through the outbox: the box clears at once.
  const postBoth = () => {
    const text = draft.latest();
    if (!text.trim()) return;
    setBody("");
    tell(text, { onPr: true, box: "comment", onSent: onQuickSent });
  };
  const tellOnly = () => {
    const text = draft.latest();
    if (!text.trim()) return;
    setBody("");
    tell(text, { onPr: false, box: "comment" });
    toast.show("Queued for the ticket's agent.");
  };
  return (
    <View style={{ gap: space[3] }}>
      <View ref={placeRef("description") as never} collapsable={false} style={{ padding: space[3], borderRadius: radii.lg, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.surface, gap: space[1.5] }}>
        <Text style={{ color: colors.textMuted, ...font.caption }}>
          <Text style={{ color: colors.text, fontWeight: weight.semibold }}>{page.pr.author}</Text> opened {timeAgo(page.pr.createdAt, { ago: true })}
        </Text>
        {page.pr.body ? <LinkedMarkdown plain theme={theme}>{page.pr.body}</LinkedMarkdown> : <Text style={{ ...font.body, color: colors.textMuted }}>No description.</Text>}
      </View>
      {items.map((item) => (
        <View key={item.id} ref={placeRef(`item:${item.id}`) as never} collapsable={false} style={{ padding: space[3], borderRadius: radii.lg, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.surface, gap: space[1.5] }}>
          <View style={{ flexDirection: "row", alignItems: "center", gap: space[1.5], flexWrap: "wrap" }}>
            <Text style={{ ...font.body, color: colors.text, fontWeight: weight.semibold }}>{item.author}</Text>
            {item.review ? <Pill theme={theme} label={REVIEW_LABEL[item.review] ?? item.review.toLowerCase()} color={pill(item.review)} /> : null}
            <Text style={{ color: colors.textMuted, ...font.caption }}>{timeAgo(item.at)}</Text>
          </View>
          {item.body ? <LinkedMarkdown plain theme={theme}>{item.body}</LinkedMarkdown> : null}
          {item.review && dismissable.has(item.id) && page.pr.state === "OPEN" ? <DismissReview theme={theme} page={page} reviewId={item.id} author={item.author} /> : null}
        </View>
      ))}
      {mergeBox ? <View ref={placeRef("merge") as never} collapsable={false}>{mergeBox}</View> : null}
      <View ref={placeRef("comment") as never} collapsable={false} style={{ gap: space[2] }}>
        <TextInput
          accessibilityLabel="Comment on the pull request"
          placeholder={verdict.ok ? "Leave a comment" : (verdict.reason ?? "")}
          placeholderTextColor={colors.textMuted}
          editable={verdict.ok}
          value={body}
          onChangeText={setBody}
          onSend={issueId ? postBoth : post}
          canSend={Boolean(body.trim()) && (issueId ? true : !busy) && verdict.ok}
          multiline
          style={{ ...font.body, minHeight: 80, color: colors.text, textAlignVertical: "top", borderWidth: 1, borderColor: colors.inputBorder, borderRadius: radii.md, padding: space[2], backgroundColor: colors.input }}
        />
        <View style={{ flexDirection: "row", justifyContent: "flex-end", gap: space[2], flexWrap: "wrap" }}>
          {issueId && (
            <Button
              theme={theme}
              label="Tell the agent"
              accessibilityLabel="Send this to the ticket's agent"
              disabled={!body.trim()}
              onPress={tellOnly}
            />
          )}
          <Button theme={theme} tone={issueId ? "plain" : "primary"} label={op.isPending ? "Posting…" : "Comment"} accessibilityLabel="Post comment" disabled={!body.trim() || busy || !verdict.ok} shortcut={issueId ? undefined : "send"} onPress={post} />
          {issueId && (
            <Button
              theme={theme}
              tone="primary"
              label="Comment and tell the agent"
              accessibilityLabel="Post comment and tell the agent"
              disabled={!body.trim() || !verdict.ok}
              shortcut="send"
              onPress={postBoth}
            />
          )}
        </View>
      </View>
    </View>
  );
}
