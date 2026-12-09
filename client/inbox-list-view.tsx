import { usePullRefresh } from "./pull-refresh";
import type { PluginTheme } from "@getpaseo/plugin";
import { Icon } from "@getpaseo/plugin/client/ui";
import { Modal } from "./modal";
import { ConfirmButtons } from "./pr-ui";
import { useState } from "react";
import { Pressable, RefreshControl, ScrollView, Text, View } from "react-native";
import { ListSkeleton } from "./skeleton";
import { rememberTicketHint } from "./ticket-hint";
import { HostDownBanner, ListEmpty, ListError, StaleRow } from "./list-state";
import { INBOX_BULK_ACTIONS, INBOX_FILTERS, INBOX_SNOOZES } from "../shared/contracts";
import { useInboxActions, useInboxRows, useUnreadCounts, type InboxFilter } from "./inbox-data";
import { useShownHosts } from "./hosts";
import { bulkNeedsConfirm, EMPTY_TEXT, FILTER_LABELS, menuActions, ROW_ACTION_LABELS, unreadCount, type BulkAction, type HostRow } from "./inbox-list";
import { InboxRowView } from "./inbox-row";
import { SourceProvider, sourceOf } from "./source";
import { KeyHint } from "./shortcut-runtime";

interface InboxListProps {
  theme: PluginTheme;
  compact: boolean;
  filter: InboxFilter;
  onFilter(filter: InboxFilter): void;
  // The open row's key (host and ticket), on wide layouts.
  selectedKey: string | null;
  onOpen(row: HostRow): void;
}

// The keys that do a row action on the open ticket, shown beside it in the row's menu.
const ROW_SHORTCUTS: Partial<Record<string, string>> = { archive: "inbox.archive", read: "inbox.unread", unread: "inbox.unread" };

type Menu = { kind: "row"; row: HostRow; stage: "main" | "snooze" } | { kind: "header"; stage: "main" | "confirm" } | null;

export function InboxList({ theme, compact, filter, onFilter, selectedKey, onOpen }: InboxListProps) {
  const { colors } = theme;
  const [menu, setMenu] = useState<Menu>(null);
  const [swiped, setSwiped] = useState<string | null>(null);
  const hosts = useShownHosts();
  const list = useInboxRows(filter, hosts.shown);
  const pull = usePullRefresh(list.refetch);
  const { rows } = list;
  const counts = useUnreadCounts(hosts.shown);
  const unread = filter === "inbox" ? unreadCount(rows) : counts.total;
  const { act, bulk } = useInboxActions();

  function open(row: HostRow) {
    rememberTicketHint(row.issueId, { identifier: row.identifier, title: row.title });
    if (row.unread) act(row, "read");
    onOpen(row);
  }

  const choice = (label: string, onPress: () => void, accessibilityLabel = label, danger = false, shortcut?: string) => (
    <Pressable
      key={label}
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel}
      onPress={onPress}
      style={{ paddingVertical: 12, paddingHorizontal: 4, borderBottomWidth: 1, borderBottomColor: colors.border }}
    >
      <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
        <Text style={{ flex: 1, color: danger ? colors.statusDanger : colors.foreground, fontSize: 15 }}>{label}</Text>
        {shortcut ? <KeyHint action={shortcut} /> : null}
      </View>
    </Pressable>
  );

  function runRowAction(row: HostRow, action: string, until?: (typeof INBOX_SNOOZES)[number]["until"]) {
    setMenu(null);
    setSwiped(null);
    if (action === "snooze" && until) act(row, "snooze", until);
    else act(row, action === "archive" ? "archive" : (action as "read" | "unread" | "unsnooze" | "unarchive"));
  }

  function runBulk(action: BulkAction) {
    setMenu(null);
    bulk(action, hosts.shown);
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
              ? choice("Snooze ▸", () => setMenu({ ...menu, stage: "snooze" }), "Snooze", false, "inbox.snooze")
              : choice(ROW_ACTION_LABELS[action], () => runRowAction(row, action), ROW_ACTION_LABELS[action], false, ROW_SHORTCUTS[action]),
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
          <ConfirmButtons
            theme={theme}
            compact={compact}
            cancel={{ label: "Cancel", accessibilityLabel: "Cancel archive all", onPress: () => setMenu(null) }}
            confirm={{ label: "Archive all", accessibilityLabel: "Confirm archive all", destructive: true, onPress: () => runBulk("archive_all") }}
          />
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
        refreshControl={<RefreshControl refreshing={pull.refreshing} onRefresh={pull.onRefresh} tintColor={colors.foregroundMuted} />}
        contentContainerStyle={{ paddingBottom: 24 }}
      >
        <HostDownBanner theme={theme} onRetry={() => void list.refetch()} />
        {list.errors.filter((error) => !hosts.isStale(error.hostId)).map((error) => (
          <ListError key={error.hostId} theme={theme} where={hosts.multi ? hosts.label(error.hostId) : null} host={hosts.label(error.hostId)} message={error.message} onRetry={() => void list.refetch()} />
        ))}
        {list.loading && rows.length === 0 && <ListSkeleton theme={theme} />}
        {!list.loading && rows.length === 0 && list.errors.length < Math.max(1, hosts.shown.length) && <ListEmpty theme={theme} title={empty.title} hint={empty.hint} />}
        {rows.map((row) => (
          // Each row reads its own host's data (its PR chips).
          <SourceProvider key={row.key} source={sourceOf(row)}>
          <StaleRow stale={hosts.isStale(row.hostId)}>
          <InboxRowView
            theme={theme}
            row={row}
            hostTag={hosts.multi ? hosts.label(row.hostId) : null}
            hostTagId={row.hostId}
            compact={compact}
            selected={selectedKey === row.key}
            swipeable={compact && filter === "inbox"}
            swipeOpen={swiped === row.key}
            onSwipeOpen={(isOpen) => setSwiped(isOpen ? row.key : swiped === row.key ? null : swiped)}
            onOpen={() => open(row)}
            onMenu={() => setMenu({ kind: "row", row, stage: "main" })}
            onArchive={() => runRowAction(row, "archive")}
          />
          </StaleRow>
          </SourceProvider>
        ))}
      </ScrollView>
      <Modal title={menu?.kind === "row" ? menu.row.title : "Inbox"} open={menu !== null} onOpenChange={(isOpen) => !isOpen && setMenu(null)}>
        <Modal.Content>{menuBody()}</Modal.Content>
      </Modal>
    </View>
  );
}
