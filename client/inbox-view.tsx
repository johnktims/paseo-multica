import type { PluginTheme } from "@getpaseo/plugin";
import type { PluginOpenScreenInput } from "@getpaseo/plugin/client";
import { useState } from "react";
import { Text, View } from "react-native";
import type { InboxFilter, TicketRef } from "./inbox-data";
import { rowKey } from "./inbox-list";
import { InboxList } from "./inbox-list-view";
import { InboxTicket } from "./inbox-ticket";
import { sourceOf, sourceParams } from "./source";
import { INBOX_TICKET_SCOPE } from "./ticket-queue";

export const LIST_WIDTH = 360;

// Kept while the app runs, so coming back from a ticket screen lands on the same tab.
let rememberedFilter: InboxFilter = "inbox";

interface InboxViewProps {
  theme: PluginTheme;
  compact: boolean;
  openScreen(input: PluginOpenScreenInput): void;
}

// Wide layouts: the list on the left and the selected ticket on the right. Compact: the list, and a
// tap pushes the ticket screen.
export function InboxView({ theme, compact, openScreen }: InboxViewProps) {
  const { colors } = theme;
  const [filter, setFilterState] = useState<InboxFilter>(rememberedFilter);
  const [selected, setSelected] = useState<TicketRef | null>(null);
  const setFilter = (next: InboxFilter) => {
    rememberedFilter = next;
    setFilterState(next);
  };
  const list = (
    <InboxList
      theme={theme}
      compact={compact}
      filter={filter}
      onFilter={setFilter}
      selectedKey={compact || !selected ? null : rowKey(selected.hostId, selected.issueId, selected.connection)}
      onOpen={(row) =>
        compact
          ? openScreen({ screenId: "issue", params: { issueId: row.issueId, scope: INBOX_TICKET_SCOPE, ...sourceParams(row), ...(row.identifier ? { identifier: row.identifier } : {}) } })
          : setSelected({ ...sourceOf(row), issueId: row.issueId })
      }
    />
  );
  if (compact) return <View style={{ flex: 1 }}>{list}</View>;
  return (
    <View style={{ flex: 1, flexDirection: "row", borderTopWidth: 1, borderTopColor: colors.border }}>
      <View style={{ width: LIST_WIDTH, borderRightWidth: 1, borderRightColor: colors.border }}>{list}</View>
      <View style={{ flex: 1 }}>
        {selected ? (
          <InboxTicket
            key={rowKey(selected.hostId, selected.issueId, selected.connection)}
            theme={theme}
            compact={false}
            ticket={selected}
            onSelect={setSelected}
            openScreen={openScreen}
          />
        ) : (
          <View style={{ flex: 1, alignItems: "center", justifyContent: "center", backgroundColor: colors.surface0 }}>
            <Text style={{ color: colors.foregroundMuted }}>Select a notification to view details</Text>
          </View>
        )}
      </View>
    </View>
  );
}
