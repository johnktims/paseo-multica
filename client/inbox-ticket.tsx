import type { PluginTheme } from "@getpaseo/plugin";
import type { PluginOpenScreenInput } from "@getpaseo/plugin/client";
import { Icon } from "@getpaseo/plugin/client/ui";
import { useState } from "react";
import { Pressable, Text, View } from "react-native";
import { INBOX_SNOOZES } from "../shared/contracts";
import { useInboxActions, useInboxRows, type TicketRef, type Until } from "./inbox-data";
import { nextAfter, rowKey } from "./inbox-list";
import { useShownHosts } from "./hosts";
import { RapidBanner, RapidBar, useRapid } from "./rapid-view";
import { SourceProvider, sourceOf, sourceParams } from "./source";
import { TicketPage } from "./ticket-page";

interface InboxTicketProps {
  theme: PluginTheme;
  compact: boolean;
  ticket: TicketRef;
  // Called with the ticket to show next (perhaps on another host), or null when the inbox has
  // nothing left to show.
  onSelect(ticket: TicketRef | null): void;
  openScreen(input: PluginOpenScreenInput): void;
}

// An open inbox ticket: the ticket itself with Snooze, Archive and a menu above it. Archiving or
// snoozing moves on to the next row; with rapid review's "Jump to next" on, it goes to the next
// ticket needing you instead (unread inbox first), with Undo and Stay.
export function InboxTicket(props: InboxTicketProps) {
  return (
    <SourceProvider source={sourceOf(props.ticket)}>
      <InboxTicketBody {...props} />
    </SourceProvider>
  );
}

function InboxTicketBody({ theme, compact, ticket, onSelect, openScreen }: InboxTicketProps) {
  const source = sourceOf(ticket);
  const { issueId } = ticket;
  const { colors } = theme;
  const [panel, setPanel] = useState<"snooze" | "more" | null>(null);
  const hosts = useShownHosts();
  const { rows } = useInboxRows("inbox", hosts.shown);
  const { act } = useInboxActions();
  const key = rowKey(source.hostId, issueId, source.connection);
  const row = rows.find((candidate) => candidate.key === key);
  const rapid = useRapid({
    currentId: issueId,
    jump: (id) => onSelect({ ...source, issueId: id }),
    openBoard: () => openScreen({ screenId: "board", params: { section: "board" } }),
  });

  function leave(change: "archive" | "snooze", until: Until | null = null) {
    if (!row) return;
    if (rapid.on) {
      const gone = row;
      act(gone, change, until);
      setPanel(null);
      rapid.handedBack(change === "archive" ? `Archived ${gone.identifier}.` : `Snoozed ${gone.identifier}.`, () => act(gone, change === "archive" ? "unarchive" : "unsnooze"));
      return;
    }
    const next = nextAfter(rows, key, (candidate) => candidate.key);
    act(row, change, until);
    if (next?.unread) act(next, "read");
    setPanel(null);
    onSelect(next ? { ...sourceOf(next), issueId: next.issueId } : null);
  }

  const button = (label: string, onPress: () => void, accessibilityLabel: string, active = false) => (
    <Pressable
      key={label}
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel}
      accessibilityState={{ expanded: active }}
      onPress={onPress}
      style={{ paddingHorizontal: 12, paddingVertical: 6, borderRadius: 6, borderWidth: 1, borderColor: colors.border, backgroundColor: active ? colors.surface2 : colors.surface1 }}
    >
      <Text style={{ color: colors.foreground, fontSize: 13 }}>{label}</Text>
    </Pressable>
  );

  return (
    <View style={{ flex: 1, backgroundColor: colors.surface0 }}>
      {row && (
        <View style={{ gap: 8, paddingHorizontal: compact ? 12 : 24, paddingVertical: 8, borderBottomWidth: 1, borderBottomColor: colors.border }}>
          <View style={{ flexDirection: "row", alignItems: "center", gap: 8, justifyContent: "flex-end" }}>
            {button("Snooze", () => setPanel(panel === "snooze" ? null : "snooze"), "Snooze this ticket", panel === "snooze")}
            {button("Archive", () => leave("archive"), "Archive this ticket")}
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="More inbox actions"
              accessibilityState={{ expanded: panel === "more" }}
              onPress={() => setPanel(panel === "more" ? null : "more")}
              style={{ padding: 8, borderRadius: 6 }}
            >
              <Icon name="Ellipsis" size={18} color={colors.foregroundMuted} />
            </Pressable>
          </View>
          {panel === "snooze" && (
            <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 6, justifyContent: "flex-end" }}>
              {INBOX_SNOOZES.map((option) => button(option.label, () => leave("snooze", option.until), `Snooze for ${option.label}`))}
            </View>
          )}
          {panel === "more" && (
            <View style={{ flexDirection: "row", gap: 6, justifyContent: "flex-end" }}>
              {button(
                "Mark unread",
                () => {
                  act(row, "unread");
                  setPanel(null);
                },
                "Mark this ticket unread",
              )}
            </View>
          )}
        </View>
      )}
      <TicketPage
        key={key}
        theme={theme}
        compact={compact}
        issueId={issueId}
        highlightCommentId={row?.commentId ?? undefined}
        onOpenPr={(repo, number) => openScreen({ screenId: "pr", params: { repo, number: String(number), issueId, ...sourceParams(source) } })}
        onOpenIssue={(id) => openScreen({ screenId: "issue", params: { issueId: id, scope: "all", ...sourceParams(source) } })}
        rapid={
          <>
            <RapidBar theme={theme} rapid={rapid} compact={compact} />
            <RapidBanner theme={theme} rapid={rapid} compact={compact} />
          </>
        }
        onCommentSent={() => rapid.handedBack("Sent to the agent.")}
      />
    </View>
  );
}
