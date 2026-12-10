// How the comment outbox (client/outbox.ts) shows: a comment waiting, being sent or not sent sits in
// the ticket's timeline where it will appear, with Retry, Edit and Discard when it wasn't sent; on
// other screens an alert names a ticket whose comment wasn't sent and opens it.
import type { PluginTheme } from "@getpaseo/plugin";
import { Icon, Markdown } from "@getpaseo/plugin/client/ui";
import { useEffect, useRef, useState } from "react";
import { ActivityIndicator, Pressable, Text, View } from "react-native";
import { Avatar } from "./avatar";
import { heldBy, isChatEntry, laneOf, statusLine, type OutboxEntry } from "./outbox";
import { discardEntry, dismissEntry, editEntry, retryEntry, useOutboxEntries, useShownLanes } from "./outbox-store";
import { transportFor } from "./host-links";
import { parseSourceKey } from "./source-key";

function LinkButton({ theme, label, accessibilityLabel, onPress, danger }: { theme: PluginTheme; label: string; accessibilityLabel: string; onPress(): void; danger?: boolean }) {
  const { colors } = theme;
  return (
    // About 23 tall: 11 of slop above and below makes 44.
    <Pressable accessibilityRole="button" accessibilityLabel={accessibilityLabel} onPress={onPress} hitSlop={{ top: 11, bottom: 11, left: 6, right: 6 }} style={({ pressed }) => ({ paddingHorizontal: 6, paddingVertical: 3, borderRadius: 6, backgroundColor: pressed ? colors.surface2 : "transparent" })}>
      <Text style={{ color: danger ? colors.statusDanger : colors.accent, fontSize: 13, fontWeight: "500" }}>{label}</Text>
    </Pressable>
  );
}

// The status line and, for a failed entry, its buttons.
export function OutboxStatus({ theme, entry, all }: { theme: PluginTheme; entry: OutboxEntry; all: OutboxEntry[] }) {
  const { colors } = theme;
  const held = heldBy(all, entry.id);
  const reachable = transportFor(parseSourceKey(entry.source).hostId) !== null;
  const line = statusLine(entry, held, reachable);
  const failed = entry.status === "failed";
  return (
    <View style={{ gap: 4 }}>
      <View accessibilityLabel={line} style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
        {failed ? (
          <Icon name="CircleAlert" size={13} color={colors.statusDanger} />
        ) : entry.status === "sending" && !held && reachable ? (
          <ActivityIndicator size="small" color={colors.foregroundMuted} style={{ transform: [{ scale: 0.6 }], width: 13, height: 13 }} />
        ) : entry.status === "sent" ? (
          <Icon name="Check" size={13} color={colors.foregroundMuted} />
        ) : (
          <Icon name="Clock" size={13} color={colors.foregroundMuted} />
        )}
        <Text style={{ flex: 1, color: failed ? colors.statusDanger : colors.foregroundMuted, fontSize: 12 }}>{line}</Text>
      </View>
      {failed && (
        <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 4, marginLeft: 13 }}>
          <LinkButton theme={theme} label="Retry" accessibilityLabel="Retry sending" onPress={() => retryEntry(entry.id)} />
          <LinkButton theme={theme} label="Edit" accessibilityLabel={isChatEntry(entry) ? "Edit unsent message" : "Edit unsent comment"} onPress={() => editEntry(entry.id)} />
          <LinkButton theme={theme} label="Discard" accessibilityLabel={isChatEntry(entry) ? "Discard unsent message" : "Discard unsent comment"} danger onPress={() => discardEntry(entry.id)} />
        </View>
      )}
    </View>
  );
}

// How long a comment you sent shows a quiet "Sent" once Multica has it (instead of a toast).
const SENT_SHOWN_MS = 2_000;

// The ids of comments this device sent in the last SENT_SHOWN_MS. The outbox drops a sent entry as
// soon as the ticket's comments include it, so the ids are remembered here.
export function useRecentlySent(entries: OutboxEntry[]): ReadonlySet<string> {
  const seen = useRef(new Map<string, number>());
  const [, rerender] = useState(0);
  for (const entry of entries) {
    if (entry.status === "sent" && entry.commentId && !seen.current.has(entry.commentId)) seen.current.set(entry.commentId, Date.parse(entry.sentAt ?? "") || Date.now());
  }
  const now = Date.now();
  const shown = new Set([...seen.current].filter(([, at]) => now - at < SENT_SHOWN_MS).map(([id]) => id));
  const next = Math.min(...[...seen.current.values()].map((at) => at + SENT_SHOWN_MS).filter((end) => end > now));
  useEffect(() => {
    if (!Number.isFinite(next)) return;
    const timer = setTimeout(() => rerender((n) => n + 1), next - Date.now() + 10);
    return () => clearTimeout(timer);
  }, [next]);
  return shown;
}

// A comment of yours not yet in the ticket's comments: dimmed until Multica has it.
export function PendingComment({ theme, entry, all, small }: { theme: PluginTheme; entry: OutboxEntry; all: OutboxEntry[]; small: boolean }) {
  const { colors } = theme;
  return (
    <View accessibilityLabel={`Your ${isChatEntry(entry) ? "message" : "comment"}, ${entry.status === "failed" ? "not sent" : entry.status === "sent" ? "sent" : "sending"}`} style={{ flexDirection: "row", gap: 10 }}>
      <Avatar theme={theme} name="You" size={small ? 22 : 26} dim={entry.status !== "sent"} />
      <View style={{ flex: 1, gap: 4, minWidth: 0 }}>
        <Text style={{ color: colors.foregroundMuted, fontSize: 13 }}>
          <Text style={{ color: colors.foreground, fontWeight: "600" }}>You</Text>
        </Text>
        <View style={{ opacity: entry.status === "sent" ? 1 : 0.7 }}>
          <Markdown>{entry.content}</Markdown>
        </View>
        <OutboxStatus theme={theme} entry={entry} all={all} />
      </View>
    </View>
  );
}

// A top-level comment waiting to go: a card of its own at the end of the timeline.
export function PendingCard({ theme, entry, all }: { theme: PluginTheme; entry: OutboxEntry; all: OutboxEntry[] }) {
  const { colors } = theme;
  return (
    <View style={{ padding: 12, borderRadius: 10, borderWidth: 1, borderStyle: entry.status === "sent" ? "solid" : "dashed", borderColor: entry.status === "failed" ? colors.statusDanger : colors.border, backgroundColor: colors.surface1 }}>
      <PendingComment theme={theme} entry={entry} all={all} small={false} />
    </View>
  );
}

// Failed sends for tickets not on screen, newest first; `onOpen` opens the ticket.
export function OutboxAlert({ theme, compact, onOpen }: { theme: PluginTheme; compact: boolean; onOpen(entry: OutboxEntry): void }) {
  const { colors } = theme;
  const entries = useOutboxEntries();
  const shown = useShownLanes();
  // Chat messages show their failures in the chat and its list row, not here (this opens tickets).
  const failed = entries.filter((entry) => entry.status === "failed" && !entry.dismissed && !shown.has(laneOf(entry)) && !isChatEntry(entry));
  if (failed.length === 0) return null;
  const entry = failed[failed.length - 1]!;
  const ticket = entry.identifier ?? "a ticket";
  const text = failed.length === 1 ? `Your comment on ${ticket} wasn't sent.` : `${failed.length} comments weren't sent, the last on ${ticket}.`;
  return (
    <View
      accessibilityLabel={text}
      accessibilityLiveRegion="polite"
      style={{ flexDirection: "row", alignItems: "center", flexWrap: "wrap", gap: 8, marginHorizontal: compact ? 12 : 24, marginVertical: 6, paddingHorizontal: 12, paddingVertical: 8, borderRadius: 8, borderWidth: 1, borderColor: colors.statusDanger, backgroundColor: colors.surface1 }}
    >
      <Icon name="CircleAlert" size={16} color={colors.statusDanger} />
      <Text style={{ flex: 1, minWidth: 160, color: colors.foreground }}>
        {text} <Text style={{ color: colors.foregroundMuted }}>{entry.error ?? ""}</Text>
      </Text>
      <LinkButton theme={theme} label="Open ticket" accessibilityLabel={`Open ${ticket}`} onPress={() => onOpen(entry)} />
      <LinkButton theme={theme} label="Dismiss" accessibilityLabel="Dismiss" onPress={() => failed.forEach((item) => dismissEntry(item.id))} />
    </View>
  );
}
