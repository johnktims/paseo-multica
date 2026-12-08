import type { PluginTheme } from "@getpaseo/plugin";
import type { PluginOpenScreenInput } from "@getpaseo/plugin/client";
import { Icon } from "@getpaseo/plugin/client/ui";
import { useState } from "react";
import { Pressable, Text, View } from "react-native";
import { INBOX_SNOOZES } from "../shared/contracts";
import { useInboxActions, useInboxRows, type Until } from "./inbox-data";
import { nextAfter } from "./inbox-list";
import { TicketPage } from "./ticket-page";

interface InboxTicketProps {
  theme: PluginTheme;
  compact: boolean;
  issueId: string;
  // Called with the ticket to show next, or null when the inbox has nothing left to show.
  onSelect(issueId: string | null): void;
  openScreen(input: PluginOpenScreenInput): void;
}

// An open inbox ticket: the ticket itself with Snooze, Archive and a menu above it. Archiving or
// snoozing moves on to the next row.
export function InboxTicket({ theme, compact, issueId, onSelect, openScreen }: InboxTicketProps) {
  const { colors } = theme;
  const [panel, setPanel] = useState<"snooze" | "more" | null>(null);
  const { rows } = useInboxRows("inbox");
  const { act } = useInboxActions();
  const row = rows.find((candidate) => candidate.issueId === issueId);

  function leave(change: "archive" | "snooze", until: Until | null = null) {
    if (!row) return;
    const next = nextAfter(rows, issueId);
    const target = rows.find((candidate) => candidate.issueId === next);
    act(row, change, until);
    if (target?.unread) act(target, "read");
    setPanel(null);
    onSelect(next);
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
        key={issueId}
        theme={theme}
        compact={compact}
        issueId={issueId}
        highlightCommentId={row?.commentId ?? undefined}
        onOpenPr={(repo, number) => openScreen({ screenId: "pr", params: { repo, number: String(number), issueId } })}
        onOpenIssue={(id) => openScreen({ screenId: "issue", params: { issueId: id, scope: "all" } })}
      />
    </View>
  );
}
