import type { PluginTheme } from "@getpaseo/plugin";
import { useRpc } from "@getpaseo/plugin/client";
import { Icon, Loading, useToast } from "@getpaseo/plugin/client/ui";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { Pressable, RefreshControl, ScrollView, Text, View } from "react-native";
import { INBOX_FILTERS, inboxActionRpc, inboxListRpc, type InboxListEntry } from "../shared/contracts";
import { Pulse } from "./pulse";
import { useLiveUpdates } from "./live";
import { afterAction, FILTER_LABELS, toRows, unreadCount, type InboxRow } from "./inbox-list";

type Filter = (typeof INBOX_FILTERS)[number];
type Snooze = "3h" | "tomorrow" | "1w";

const SNOOZES: { until: Snooze; label: string }[] = [
  { until: "3h", label: "3 hours" },
  { until: "tomorrow", label: "Tomorrow" },
  { until: "1w", label: "1 week" },
];

interface InboxListProps {
  theme: PluginTheme;
  compact: boolean;
  onOpenTicket(issueId: string): void;
  onWorkThroughUnread(): void;
}

export function InboxList({ theme, compact, onOpenTicket, onWorkThroughUnread }: InboxListProps) {
  const { colors } = theme;
  const [filter, setFilter] = useState<Filter>("inbox");
  const [menuFor, setMenuFor] = useState<string | null>(null);
  const [snoozing, setSnoozing] = useState(false);
  const getList = useRpc(inboxListRpc);
  const runAction = useRpc(inboxActionRpc);
  const queryClient = useQueryClient();
  const toast = useToast();
  const key = ["multica", "inbox-list", filter];
  const list = useQuery({ queryKey: key, queryFn: () => getList({ filter }), refetchInterval: useLiveUpdates().live ? false : 30_000 });
  const rows = list.data ? toRows(list.data) : [];
  const unread = unreadCount(rows);

  function act(row: InboxRow, action: "read" | "unread" | "done" | "unarchive" | "snooze" | "unsnooze", until: Snooze | null = null) {
    setMenuFor(null);
    setSnoozing(false);
    const optimistic = action === "read" || action === "unread" ? action : "remove";
    queryClient.setQueryData<InboxListEntry[]>(key, (current) => current && afterAction(current, row.issueId, optimistic));
    runAction({ issueId: row.issueId, notificationId: row.notificationId, action, until })
      .catch((error: Error) => toast.error(`Couldn't update ${row.identifier}: ${error.message}`))
      .finally(() => {
        void queryClient.invalidateQueries({ queryKey: ["multica", "inbox-list"] });
        void queryClient.invalidateQueries({ queryKey: ["multica", "inbox-count"] });
        void queryClient.invalidateQueries({ queryKey: ["multica", "inbox-queue"] });
      });
  }

  function open(row: InboxRow) {
    if (row.unread && filter === "inbox") act(row, "read");
    onOpenTicket(row.issueId);
  }

  const button = (label: string, onPress: () => void, accessibilityLabel: string, emphasis = false) => (
    <Pressable
      key={label}
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel}
      onPress={onPress}
      style={{
        paddingHorizontal: 12,
        paddingVertical: 8,
        borderRadius: 6,
        borderWidth: 1,
        borderColor: emphasis ? colors.accent : colors.border,
        backgroundColor: emphasis ? colors.accent : colors.surface1,
      }}
    >
      <Text style={{ color: emphasis ? colors.accentForeground : colors.foreground, fontSize: 13 }}>{label}</Text>
    </Pressable>
  );

  function Menu({ row }: { row: InboxRow }) {
    return (
      <View style={{ gap: 8, paddingTop: 10, paddingLeft: 22 }}>
        <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}>
          {filter === "inbox" &&
            button(row.unread ? "Mark read" : "Mark unread", () => act(row, row.unread ? "read" : "unread"), row.unread ? `Mark ${row.identifier} read` : `Mark ${row.identifier} unread`)}
          {filter === "inbox" && button("Archive", () => act(row, "done"), `Archive ${row.identifier}`)}
          {filter === "inbox" && button(snoozing ? "Cancel" : "Snooze", () => setSnoozing(!snoozing), `Snooze ${row.identifier}`)}
          {filter === "archived" && button("Unarchive", () => act(row, "unarchive"), `Unarchive ${row.identifier}`)}
          {filter === "snoozed" && button("Unsnooze", () => act(row, "unsnooze"), `Unsnooze ${row.identifier}`)}
        </View>
        {snoozing && filter === "inbox" && (
          <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}>
            {SNOOZES.map((option) => button(option.label, () => act(row, "snooze", option.until), `Snooze ${row.identifier} for ${option.label}`))}
          </View>
        )}
      </View>
    );
  }

  function Row({ row }: { row: InboxRow }) {
    const menuOpen = menuFor === row.issueId;
    const text = row.unread ? colors.foreground : colors.foregroundMuted;
    return (
      <View
        style={{
          borderBottomWidth: 1,
          borderBottomColor: colors.border,
          borderLeftWidth: 3,
          borderLeftColor: row.actionRequired ? colors.statusWarning : "transparent",
          paddingLeft: compact ? 9 : 13,
          paddingRight: compact ? 4 : 8,
          paddingVertical: 4,
        }}
      >
        <View style={{ flexDirection: "row", alignItems: "center" }}>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={`${row.identifier}: ${row.title}, ${row.unread ? "unread" : "read"}${row.actionRequired ? ", action required" : ""}`}
            onPress={() => open(row)}
            onLongPress={() => {
              setSnoozing(false);
              setMenuFor(menuOpen ? null : row.issueId);
            }}
            style={{ flex: 1, flexDirection: "row", alignItems: "flex-start", gap: 10, paddingVertical: 8 }}
          >
            <View
              style={{ width: 8, height: 8, borderRadius: 4, marginTop: 7, backgroundColor: row.unread ? colors.accent : "transparent" }}
            />
            <View style={{ flex: 1, gap: 2 }}>
              <View style={{ flexDirection: "row", alignItems: "baseline", gap: 8 }}>
                <Text style={{ color: colors.foregroundMuted, fontSize: 12 }}>{row.identifier}</Text>
                <View style={{ flex: 1 }}>
                  <Pulse active={row.running}>
                    <Text numberOfLines={1} style={{ color: text, fontSize: 15, fontWeight: row.unread ? "600" : "400" }}>
                      {row.title}
                    </Text>
                  </Pulse>
                </View>
              </View>
              <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
                <Text numberOfLines={1} style={{ flexShrink: 1, color: text, fontSize: 13 }}>
                  {row.who} · {row.age}
                </Text>
                {row.actionRequired && (
                  <View style={{ paddingHorizontal: 6, paddingVertical: 1, borderRadius: 4, borderWidth: 1, borderColor: colors.statusWarning }}>
                    <Text style={{ color: colors.statusWarning, fontSize: 11, fontWeight: "600" }}>Action required</Text>
                  </View>
                )}
              </View>
            </View>
          </Pressable>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={`Actions for ${row.identifier}`}
            accessibilityState={{ expanded: menuOpen }}
            onPress={() => {
              setSnoozing(false);
              setMenuFor(menuOpen ? null : row.issueId);
            }}
            style={{ padding: 10, borderRadius: 6 }}
          >
            <Icon name="Ellipsis" size={18} color={colors.foregroundMuted} />
          </Pressable>
        </View>
        {menuOpen && <Menu row={row} />}
        {menuOpen && <View style={{ height: 8 }} />}
      </View>
    );
  }

  return (
    <View style={{ flex: 1, backgroundColor: colors.surface0 }}>
      <View
        style={{
          flexDirection: "row",
          alignItems: "center",
          justifyContent: "space-between",
          gap: 8,
          flexWrap: "wrap",
          paddingHorizontal: compact ? 12 : 24,
          paddingVertical: 10,
          borderBottomWidth: 1,
          borderBottomColor: colors.border,
        }}
      >
        <View style={{ flexDirection: "row", gap: 4 }}>
          {INBOX_FILTERS.map((value) => {
            const selected = filter === value;
            return (
              <Pressable
                key={value}
                accessibilityRole="tab"
                accessibilityLabel={`Show ${FILTER_LABELS[value]}`}
                accessibilityState={{ selected }}
                onPress={() => {
                  setFilter(value);
                  setMenuFor(null);
                }}
                style={{ paddingHorizontal: 12, paddingVertical: 6, borderRadius: 6, backgroundColor: selected ? colors.surface2 : "transparent" }}
              >
                <Text style={{ color: selected ? colors.foreground : colors.foregroundMuted }}>{FILTER_LABELS[value]}</Text>
              </Pressable>
            );
          })}
        </View>
        {filter === "inbox" &&
          button(unread > 0 ? `Work through unread (${unread})` : "Work through unread", onWorkThroughUnread, "Work through unread", unread > 0)}
      </View>
      <ScrollView
        style={{ flex: 1 }}
        keyboardShouldPersistTaps="handled"
        refreshControl={<RefreshControl refreshing={list.isRefetching} onRefresh={() => void list.refetch()} tintColor={colors.foregroundMuted} />}
        contentContainerStyle={{ paddingHorizontal: compact ? 4 : 16, paddingBottom: 24 }}
      >
        {list.error && <Text style={{ color: colors.statusDanger, padding: 12 }}>{list.error.message}</Text>}
        {!list.data && !list.error && <Loading />}
        {list.data && rows.length === 0 && (
          <Text style={{ color: colors.foregroundMuted, textAlign: "center", paddingVertical: 32 }}>
            {filter === "inbox" ? "Nothing in your inbox." : `Nothing ${FILTER_LABELS[filter].toLowerCase()}.`}
          </Text>
        )}
        {rows.map((row) => (
          <Row key={row.issueId} row={row} />
        ))}
      </ScrollView>
    </View>
  );
}
