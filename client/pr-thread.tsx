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
import { font, mono, radii, space, weight } from "./tokens";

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
      <Text style={{ width: 16, textAlign: "center", color: colors.foregroundMuted, fontFamily: MONO, ...mono.base }}>{kind === "add" ? "+" : "−"}</Text>
      <Text style={{ flex: 1, color: colors.foreground, fontFamily: MONO, ...mono.base }}>{text || " "}</Text>
    </View>
  );
  return (
    <View style={{ borderWidth: 1, borderColor: colors.border, borderRadius: radii.md, overflow: "hidden" }}>
      <Text style={{ paddingHorizontal: space[2], paddingVertical: space[1], color: colors.foregroundMuted, ...font.caption, backgroundColor: colors.surface1 }}>Suggested change</Text>
      {(before ?? []).map((text, i) => row(text, "del", i))}
      {after.map((text, i) => row(text, "add", i))}
    </View>
  );
}

export function CommentBody({ theme, body, before }: { theme: PluginTheme; body: string; before: string[] | null }) {
  return (
    <View style={{ gap: space[1.5] }}>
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
        style={{ marginHorizontal: space[2], marginVertical: space[1], padding: space[2], borderRadius: radii.lg, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.surface1, flexDirection: "row", gap: space[2], alignItems: "center" }}
      >
        <Pill theme={theme} label="Resolved" color={colors.statusSuccess} />
        <Text numberOfLines={1} style={{ flex: 1, color: colors.foregroundMuted, ...font.caption }}>
          {first?.author}: {first?.body.split("\n")[0]}
        </Text>
        <Text style={{ color: colors.foregroundMuted, ...font.caption }}>{thread.comments.length} comment{thread.comments.length === 1 ? "" : "s"}</Text>
      </Pressable>
    );
  }
  const before = originalLines(file, thread);
  return (
    <View
      accessibilityLabel={`Review thread on ${thread.path}${where ? ` line ${range}` : ""}`}
      style={{ marginHorizontal: space[2], marginVertical: space[1.5], borderRadius: radii.lg, borderWidth: 1, borderColor: thread.isOutdated ? colors.statusWarning : colors.border, backgroundColor: colors.surface1, overflow: "hidden" }}
    >
      {(thread.isOutdated || thread.isResolved || thread.startLine) && (
        <View style={{ flexDirection: "row", alignItems: "center", gap: space[1.5], paddingHorizontal: space[2.5], paddingTop: space[2] }}>
          {thread.isOutdated && <Pill theme={theme} label="Outdated" color={colors.statusWarning} />}
          {thread.isResolved && <Pill theme={theme} label="Resolved" color={colors.statusSuccess} />}
          <Text style={{ color: colors.foregroundMuted, ...font.caption }}>
            {thread.isOutdated ? `was line ${thread.originalLine ?? "?"}` : thread.startLine ? `lines ${range}` : ""}
          </Text>
        </View>
      )}
      {thread.isOutdated && first?.diffHunk ? (
        <Text numberOfLines={6} style={{ marginHorizontal: space[2.5], marginTop: space[1.5], padding: space[1.5], borderRadius: radii.sm, backgroundColor: colors.surface0, color: colors.foregroundMuted, fontFamily: MONO, ...mono.small }}>
          {first.diffHunk.split("\n").slice(-5).join("\n")}
        </Text>
      ) : null}
      {thread.comments.map((comment, index) => (
        <View key={comment.id} style={{ paddingHorizontal: space[2.5], paddingVertical: space[2], gap: space[1], borderTopWidth: index ? 1 : 0, borderTopColor: colors.border }}>
          <View style={{ flexDirection: "row", alignItems: "center", gap: space[1.5] }}>
            <Text style={{ color: colors.foreground, fontWeight: weight.semibold, ...font.label }}>{comment.author}</Text>
            <Text style={{ color: colors.foregroundMuted, ...font.caption }}>{timeAgo(comment.at)}</Text>
            {comment.pending && <Pill theme={theme} label="Pending" color={colors.statusWarning} />}
            <View style={{ flex: 1 }} />
            {comment.pending && (
              <Pressable accessibilityRole="button" accessibilityLabel="Remove this pending comment" onPress={() => onDeletePending(comment.id)} disabled={busy} hitSlop={6}>
                <Text style={{ color: colors.statusDanger, ...font.caption }}>Remove</Text>
              </Pressable>
            )}
          </View>
          <CommentBody theme={theme} body={comment.body} before={before} />
        </View>
      ))}
      {!pendingOnly && (
        <View style={{ flexDirection: "row", gap: space[2], padding: space[2], borderTopWidth: 1, borderTopColor: colors.border, justifyContent: "flex-end" }}>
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
