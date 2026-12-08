import type { PluginTheme } from "@getpaseo/plugin";
import { useRpc } from "@getpaseo/plugin/client";
import { Icon, Loading, Modal } from "@getpaseo/plugin/client/ui";
import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { Pressable, RefreshControl, ScrollView, Text, View } from "react-native";
import { INBOX_BULK_ACTIONS, INBOX_FILTERS, INBOX_SNOOZES, inboxCountRpc } from "../shared/contracts";
import { useInboxActions, useInboxRows, type InboxFilter } from "./inbox-data";
import { bulkNeedsConfirm, EMPTY_TEXT, FILTER_LABELS, menuActions, ROW_ACTION_LABELS, unreadCount, type BulkAction, type InboxRow } from "./inbox-list";
import { InboxRowView } from "./inbox-row";

interface InboxListProps {
  theme: PluginTheme;
  compact: boolean;
  filter: InboxFilter;
  onFilter(filter: InboxFilter): void;
  selectedId: string | null;
  onOpen(issueId: string): void;
}

type Menu = { kind: "row"; row: InboxRow; stage: "main" | "snooze" } | { kind: "header"; stage: "main" | "confirm" } | null;

export function InboxList({ theme, compact, filter, onFilter, selectedId, onOpen }: InboxListProps) {
  const { colors } = theme;
  const [menu, setMenu] = useState<Menu>(null);
  const [swiped, setSwiped] = useState<string | null>(null);
  const { query: list, rows } = useInboxRows(filter);
  const getCount = useRpc(inboxCountRpc);
  const count = useQuery({ queryKey: ["multica", "inbox-count"], queryFn: () => getCount({}) });
  const unread = filter === "inbox" ? unreadCount(rows) : (count.data?.unread ?? 0);
  const { act, bulk } = useInboxActions();

  function open(row: InboxRow) {
    if (row.unread) act(row, "read");
    onOpen(row.issueId);
  }

  const choice = (label: string, onPress: () => void, accessibilityLabel = label, danger = false) => (
    <Pressable
      key={label}
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel}
      onPress={onPress}
      style={{ paddingVertical: 12, paddingHorizontal: 4, borderBottomWidth: 1, borderBottomColor: colors.border }}
    >
      <Text style={{ color: danger ? colors.statusDanger : colors.foreground, fontSize: 15 }}>{label}</Text>
    </Pressable>
  );

  function runRowAction(row: InboxRow, action: string, until?: (typeof INBOX_SNOOZES)[number]["until"]) {
    setMenu(null);
    setSwiped(null);
    if (action === "snooze" && until) act(row, "snooze", until);
    else act(row, action === "archive" ? "archive" : (action as "read" | "unread" | "unsnooze" | "unarchive"));
  }

  function runBulk(action: BulkAction) {
    setMenu(null);
    bulk(action);
  }

  function menuBody() {
    if (!menu) return null;
    if (menu.kind === "row") {
      const { row } = menu;
      if (menu.stage === "snooze") {
        return (
          <View>
            {choice("‹ Back", () => setMenu({ ...menu, stage: "main" }), "Back to actions")}
            {INBOX_SNOOZES.map((option) => choice(option.label, () => runRowAction(row, "snooze", option.until), `Snooze for ${option.label}`))}
          </View>
        );
      }
      return (
        <View>
          {menuActions(filter, row.unread).map((action) =>
            action === "snooze"
              ? choice("Snooze ▸", () => setMenu({ ...menu, stage: "snooze" }), "Snooze")
              : choice(ROW_ACTION_LABELS[action], () => runRowAction(row, action), ROW_ACTION_LABELS[action]),
          )}
        </View>
      );
    }
    if (menu.stage === "confirm") {
      return (
        <View style={{ gap: 12 }}>
          <Text style={{ color: colors.foreground, fontSize: 15 }}>
            Archive all {rows.length} {rows.length === 1 ? "notification" : "notifications"}? Snoozed tickets stay as they are.
          </Text>
          {choice("Archive all", () => runBulk("archive_all"), "Confirm archive all", true)}
          {choice("Cancel", () => setMenu(null), "Cancel archive all")}
        </View>
      );
    }
    return (
      <View>
        {INBOX_BULK_ACTIONS.map((item) =>
          choice(item.label, () => (bulkNeedsConfirm(item.action) ? setMenu({ kind: "header", stage: "confirm" }) : runBulk(item.action)), item.label, item.action === "archive_all"),
        )}
      </View>
    );
  }

  const empty = EMPTY_TEXT[filter];
  return (
    <View style={{ flex: 1, backgroundColor: colors.surface0 }}>
      <View
        style={{
          flexDirection: "row",
          alignItems: "center",
          justifyContent: "space-between",
          paddingLeft: compact ? 8 : 12,
          paddingRight: 4,
          paddingVertical: 6,
          borderBottomWidth: 1,
          borderBottomColor: colors.border,
        }}
      >
        <View style={{ flexDirection: "row", gap: 2 }}>
          {INBOX_FILTERS.map((value) => {
            const selected = filter === value;
            return (
              <Pressable
                key={value}
                accessibilityRole="tab"
                accessibilityLabel={`Show ${FILTER_LABELS[value]}`}
                accessibilityState={{ selected }}
                onPress={() => {
                  onFilter(value);
                  setSwiped(null);
                }}
                style={{ flexDirection: "row", alignItems: "center", gap: 6, paddingHorizontal: 10, paddingVertical: 6, borderRadius: 6, backgroundColor: selected ? colors.surface2 : "transparent" }}
              >
                <Text style={{ color: selected ? colors.foreground : colors.foregroundMuted, fontWeight: selected ? "600" : "400" }}>{FILTER_LABELS[value]}</Text>
                {value === "inbox" && unread > 0 && <Text style={{ color: colors.accent, fontWeight: "700" }}>{unread}</Text>}
              </Pressable>
            );
          })}
        </View>
        {filter === "inbox" && (
          <Pressable accessibilityRole="button" accessibilityLabel="Inbox actions" onPress={() => setMenu({ kind: "header", stage: "main" })} style={{ padding: 10, borderRadius: 6 }}>
            <Icon name="Ellipsis" size={18} color={colors.foregroundMuted} />
          </Pressable>
        )}
      </View>
      <ScrollView
        style={{ flex: 1 }}
        keyboardShouldPersistTaps="handled"
        refreshControl={<RefreshControl refreshing={list.isRefetching} onRefresh={() => void list.refetch()} tintColor={colors.foregroundMuted} />}
        contentContainerStyle={{ paddingBottom: 24 }}
      >
        {list.error && <Text style={{ color: colors.statusDanger, padding: 12 }}>{list.error.message}</Text>}
        {!list.data && !list.error && <Loading />}
        {list.data && rows.length === 0 && (
          <View style={{ alignItems: "center", gap: 6, paddingVertical: 48, paddingHorizontal: 24 }}>
            <Text style={{ color: colors.foreground, fontSize: 16, fontWeight: "600" }}>{empty.title}</Text>
            {empty.hint ? <Text style={{ color: colors.foregroundMuted, textAlign: "center" }}>{empty.hint}</Text> : null}
          </View>
        )}
        {rows.map((row) => (
          <InboxRowView
            key={row.issueId}
            theme={theme}
            row={row}
            selected={selectedId === row.issueId}
            swipeable={compact && filter === "inbox"}
            swipeOpen={swiped === row.issueId}
            onSwipeOpen={(isOpen) => setSwiped(isOpen ? row.issueId : swiped === row.issueId ? null : swiped)}
            onOpen={() => open(row)}
            onMenu={() => setMenu({ kind: "row", row, stage: "main" })}
            onArchive={() => runRowAction(row, "archive")}
          />
        ))}
      </ScrollView>
      <Modal title={menu?.kind === "row" ? menu.row.title : "Inbox"} open={menu !== null} onOpenChange={(isOpen) => !isOpen && setMenu(null)}>
        <Modal.Content>{menuBody()}</Modal.Content>
      </Modal>
    </View>
  );
}
