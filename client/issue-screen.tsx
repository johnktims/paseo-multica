import type { PluginOpenScreenInput, PluginScreenProps } from "@getpaseo/plugin/client";
import { Pressable, Text, View } from "react-native";
import { useState } from "react";
import { InboxTicket } from "./inbox-ticket";
import { InboxView } from "./inbox-view";
import { INBOX_LIST_SCOPE, INBOX_TICKET_SCOPE, TicketQueue } from "./ticket-queue";

// "inbox" is what older builds stored as the last ticket for the unread queue.
const LIST_SCOPES = new Set([INBOX_LIST_SCOPE, "inbox"]);

export function isInboxScope(scope: string | undefined): boolean {
  return scope === INBOX_TICKET_SCOPE || LIST_SCOPES.has(scope ?? "");
}

export function IssueScreen({ theme, layout, params, openScreen }: PluginScreenProps & { openScreen(input: PluginOpenScreenInput): void }) {
  if (params.scope === INBOX_TICKET_SCOPE && params.issueId) {
    return <InboxTicketScreen theme={theme} compact={layout.compact} first={params.issueId} openScreen={openScreen} />;
  }
  if (LIST_SCOPES.has(params.scope ?? "")) return <InboxView theme={theme} compact={layout.compact} openScreen={openScreen} />;
  return <TicketQueue theme={theme} compact={layout.compact} scope={params.scope} issueId={params.issueId} hostKey={params.identifier} openScreen={openScreen} backToBoard={!layout.compact} />;
}

// A ticket pushed from the compact inbox list. Archiving or snoozing it shows the next row's ticket
// here; with none left it says so and offers the list.
function InboxTicketScreen({ theme, compact, first, openScreen }: { theme: PluginScreenProps["theme"]; compact: boolean; first: string; openScreen(input: PluginOpenScreenInput): void }) {
  const [current, setCurrent] = useState<string | null>(first);
  const { colors } = theme;
  if (current) return <InboxTicket theme={theme} compact={compact} issueId={current} onSelect={setCurrent} openScreen={openScreen} />;
  return (
    <View style={{ flex: 1, alignItems: "center", justifyContent: "center", gap: 12, padding: 24, backgroundColor: colors.surface0 }}>
      <Text style={{ color: colors.foreground, fontSize: 16, fontWeight: "600" }}>You're all caught up</Text>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel="Back to inbox list"
        onPress={() => openScreen({ screenId: "board", params: { view: "inbox" } })}
        style={{ paddingHorizontal: 14, paddingVertical: 8, borderRadius: 6, backgroundColor: colors.accent }}
      >
        <Text style={{ color: colors.accentForeground }}>Back to inbox</Text>
      </Pressable>
    </View>
  );
}
