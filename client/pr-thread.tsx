// A review thread as it sits in the diff: comments (suggestions drawn as a small diff), and
// Reply / Resolve. Resolved threads fold to one line until tapped.
import type { PluginTheme } from "@getpaseo/plugin";
import { Markdown } from "@getpaseo/plugin/client/ui";
import { useState } from "react";
import { Pressable, Text, View } from "react-native";
import type { ReviewThread } from "../shared/contracts";
import { selectedText, splitSuggestions, type PatchFile } from "../shared/pr-diff";
import { Button, MONO, Pill, Tint } from "./pr-ui";
import { timeAgo } from "./format";

interface ThreadCardProps {
  theme: PluginTheme;
  thread: ReviewThread;
  file: PatchFile | null;
  busy: boolean;
  onReply(thread: ReviewThread): void;
  onResolve(thread: ReviewThread, resolved: boolean): void;
  onDeletePending(commentId: string): void;
}

function originalLines(file: PatchFile | null, thread: ReviewThread): string[] | null {
  if (!file || thread.line === null || thread.isOutdated) return null;
  return selectedText(file, { path: thread.path, side: thread.side, start: thread.startLine ?? thread.line, end: thread.line });
}

export function SuggestionDiff({ theme, before, after }: { theme: PluginTheme; before: string[] | null; after: string[] }) {
  const { colors } = theme;
  const row = (text: string, kind: "del" | "add", index: number) => (
    <View key={`${kind}${index}`} style={{ flexDirection: "row" }}>
      <Tint color={kind === "add" ? colors.statusSuccess : colors.statusDanger} />
      <Text style={{ width: 16, textAlign: "center", color: colors.foregroundMuted, fontFamily: MONO, fontSize: 12 }}>{kind === "add" ? "+" : "−"}</Text>
      <Text style={{ flex: 1, color: colors.foreground, fontFamily: MONO, fontSize: 12 }}>{text || " "}</Text>
    </View>
  );
  return (
    <View style={{ borderWidth: 1, borderColor: colors.border, borderRadius: 6, overflow: "hidden" }}>
      <Text style={{ paddingHorizontal: 8, paddingVertical: 4, color: colors.foregroundMuted, fontSize: 12, backgroundColor: colors.surface1 }}>Suggested change</Text>
      {(before ?? []).map((text, i) => row(text, "del", i))}
      {after.map((text, i) => row(text, "add", i))}
    </View>
  );
}

export function CommentBody({ theme, body, before }: { theme: PluginTheme; body: string; before: string[] | null }) {
  return (
    <View style={{ gap: 6 }}>
      {splitSuggestions(body).map((part, i) =>
        part.kind === "text" ? <Markdown key={i}>{part.text}</Markdown> : <SuggestionDiff key={i} theme={theme} before={before} after={part.lines} />,
      )}
    </View>
  );
}

export function ThreadCard({ theme, thread, file, busy, onReply, onResolve, onDeletePending }: ThreadCardProps) {
  const { colors } = theme;
  const [open, setOpen] = useState(!thread.isResolved);
  const first = thread.comments[0];
  const where = thread.line ?? thread.originalLine;
  const range = thread.startLine && thread.line ? `${thread.startLine}–${thread.line}` : String(where ?? "");
  const pendingOnly = thread.comments.every((c) => c.pending);
  if (!open) {
    return (
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={`Show resolved thread by ${first?.author ?? "someone"}`}
        onPress={() => setOpen(true)}
        style={{ marginHorizontal: 8, marginVertical: 4, padding: 8, borderRadius: 8, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.surface1, flexDirection: "row", gap: 8, alignItems: "center" }}
      >
        <Pill theme={theme} label="Resolved" color={colors.statusSuccess} />
        <Text numberOfLines={1} style={{ flex: 1, color: colors.foregroundMuted, fontSize: 12 }}>
          {first?.author}: {first?.body.split("\n")[0]}
        </Text>
        <Text style={{ color: colors.foregroundMuted, fontSize: 12 }}>{thread.comments.length} comment{thread.comments.length === 1 ? "" : "s"}</Text>
      </Pressable>
    );
  }
  const before = originalLines(file, thread);
  return (
    <View
      accessibilityLabel={`Review thread on ${thread.path}${where ? ` line ${range}` : ""}`}
      style={{ marginHorizontal: 8, marginVertical: 6, borderRadius: 8, borderWidth: 1, borderColor: thread.isOutdated ? colors.statusWarning : colors.border, backgroundColor: colors.surface1, overflow: "hidden" }}
    >
      {(thread.isOutdated || thread.isResolved || thread.startLine) && (
        <View style={{ flexDirection: "row", alignItems: "center", gap: 6, paddingHorizontal: 10, paddingTop: 8 }}>
          {thread.isOutdated && <Pill theme={theme} label="Outdated" color={colors.statusWarning} />}
          {thread.isResolved && <Pill theme={theme} label="Resolved" color={colors.statusSuccess} />}
          <Text style={{ color: colors.foregroundMuted, fontSize: 12 }}>
            {thread.isOutdated ? `was line ${thread.originalLine ?? "?"}` : thread.startLine ? `lines ${range}` : ""}
          </Text>
        </View>
      )}
      {thread.isOutdated && first?.diffHunk ? (
        <Text numberOfLines={6} style={{ marginHorizontal: 10, marginTop: 6, padding: 6, borderRadius: 4, backgroundColor: colors.surface0, color: colors.foregroundMuted, fontFamily: MONO, fontSize: 11 }}>
          {first.diffHunk.split("\n").slice(-5).join("\n")}
        </Text>
      ) : null}
      {thread.comments.map((comment, index) => (
        <View key={comment.id} style={{ paddingHorizontal: 10, paddingVertical: 8, gap: 4, borderTopWidth: index ? 1 : 0, borderTopColor: colors.border }}>
          <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
            <Text style={{ color: colors.foreground, fontWeight: "600", fontSize: 13 }}>{comment.author}</Text>
            <Text style={{ color: colors.foregroundMuted, fontSize: 12 }}>{timeAgo(comment.at)}</Text>
            {comment.pending && <Pill theme={theme} label="Pending" color={colors.statusWarning} />}
            <View style={{ flex: 1 }} />
            {comment.pending && (
              <Pressable accessibilityRole="button" accessibilityLabel="Remove this pending comment" onPress={() => onDeletePending(comment.id)} disabled={busy} hitSlop={6}>
                <Text style={{ color: colors.statusDanger, fontSize: 12 }}>Remove</Text>
              </Pressable>
            )}
          </View>
          <CommentBody theme={theme} body={comment.body} before={before} />
        </View>
      ))}
      {!pendingOnly && (
        <View style={{ flexDirection: "row", gap: 8, padding: 8, borderTopWidth: 1, borderTopColor: colors.border, justifyContent: "flex-end" }}>
          {thread.canReply && <Button theme={theme} small label="Reply" accessibilityLabel={`Reply to ${first?.author ?? "thread"}`} onPress={() => onReply(thread)} />}
          {thread.isResolved
            ? thread.canUnresolve && <Button theme={theme} small label="Unresolve" accessibilityLabel="Unresolve thread" disabled={busy} onPress={() => onResolve(thread, false)} />
            : thread.canResolve && <Button theme={theme} small label="Resolve" accessibilityLabel="Resolve thread" disabled={busy} onPress={() => onResolve(thread, true)} />}
          {thread.isResolved && <Button theme={theme} small label="Hide" onPress={() => setOpen(false)} />}
        </View>
      )}
    </View>
  );
}
