import { PriorityHandle, type PriorityDrop } from "./priority-drag";
import { addPriority } from "./priority-tickets";
import { UndoToastRow } from "./inbox-ticket";
import { currentUndoToast, dismissUndoToast, showUndoToast } from "./undo-toast";
import { usePullRefresh } from "./pull-refresh";
import type { PluginTheme } from "@getpaseo/plugin";
import { Icon } from "@getpaseo/plugin/client/ui";
import { Modal } from "./modal";
import { ConfirmButtons } from "./pr-ui";
import { useDeferredValue, useEffect, useRef, useState, type ReactNode, type RefObject } from "react";
import { AccessibilityInfo, findNodeHandle, Platform, Pressable, RefreshControl, ScrollView, Text, View, type ViewStyle } from "react-native";
import { ListSkeleton } from "./skeleton";
import { rememberTicketHint } from "./ticket-hint";
import { ListEmpty, ListError, StaleRow } from "./list-state";
import { INBOX_BULK_ACTIONS, INBOX_TABS, isNoticeId } from "../shared/contracts";
import { SnoozeMenu } from "./snooze-menu";
import { inboxListId, resetKept, type BulkOutcome, type FilteredInboxRows, useInboxActions, useUnreadCounts, type InboxPage, type Until } from "./inbox-data";
import { isPlacedBack, resetOrder } from "./inbox-order";
import { bulkConfirmText, bulkLabel, bulkResultText, bulkRows, bulkScope, countText, markReadLabel, markReadText, quietNotes, type OptionContext } from "./inbox-filter";
import { FILTER_BAR_HEIGHT, InboxFilterBar, type FilterPage } from "./inbox-filter-view";
import { clearDrafts, readDraft, writeDraft } from "./drafts";
import { justFlipped } from "./layout-flip";
import { useStored } from "./use-stored";
import { usePresets } from "./inbox-preset-data";
import { EMPTY_FILTERS } from "../shared/inbox-presets";
import { LIST_MIN } from "./pane-layout";
import { parseSourceKey, sourceKey } from "./source-key";
import { useShownHosts } from "./hosts";
import { bulkNeedsConfirm, nextAfter, EMPTY_TEXT, FILTERED_EMPTY, TAB_LABELS, menuActions, ROW_ACTION_LABELS, unreadCount, type BulkAction, type HostRow } from "./inbox-list";
import { InboxRowView } from "./inbox-row";
import { SourceProvider, sourceOf } from "./source";
import { KeyHint, useShortcut, useShortcutScope } from "./shortcut-runtime";
import { duration } from "./motion";
import { Arrive, Collapse, Fade, useArrivals, useLeaving, useWebHover } from "./motion-views";
import { font, heights, iconSize, radii, space, weight } from "./tokens";
import { paletteOf } from "./palette";
import { HeaderChatButton, ToolbarChatButton } from "./chat-panel";
import { useFabInset } from "./chat-panel";
import { HostUpdateHint } from "./plugin-update-view";

interface InboxListProps {
  theme: PluginTheme;
  compact: boolean;
  page: InboxPage;
  split: boolean;
  list: FilteredInboxRows;
  onNewIssue(): void;
  onOpenNavigation?(): void;
  onSearch?(): void;
  // The Search button, for focus to come back to when Search closes.
  searchRef?: RefObject<View | null>;
  onActive?(): void;
  active?: ReactNode;
  sidebar?: boolean;
  sidebarKeys?: boolean;
  priorityDrop?: PriorityDrop;
  prioritySeparated?: boolean;
  activeLabel?: string;
  onTab(tab: InboxPage): void;
  // The open row's key (host and ticket), on wide layouts.
  selectedKey: string | null;
  onOpen(row: HostRow): void;
  // Wide, with the list alone (no room for the ticket pane, issue #157): the Chat button ends its top
  // row, as the empty pane's row has it otherwise (issue #111).
  chatButton?: boolean;
}

// The keys that do a row action on the open ticket, shown beside it in the row's menu.
const ROW_SHORTCUTS: Partial<Record<string, string>> = { archive: "inbox.archive", read: "inbox.unread", unread: "inbox.unread" };

type Menu = { kind: "row"; row: HostRow; stage: "main" | "snooze" } | { kind: "header"; stage: "main" | "confirm" } | null;
type StoredMenu = { kind: "row"; rowKey: string; stage: "main" | "snooze" } | { kind: "header"; stage: "main" | "confirm" } | null;

// What the last scoped bulk action did (SWE-1677): said under the filter line, with Retry for the
// sources that failed (only their rows).
type BulkResult = { view: string; text: string; action: "read" | "archive"; failed: HostRow[]; failedLabel: string } | null;

export function InboxList({ theme, compact, page, split, list, onTab, onNewIssue, onOpenNavigation, onSearch, searchRef, onActive, active, sidebar, sidebarKeys, priorityDrop, prioritySeparated = false, activeLabel = "Active", selectedKey, onOpen, chatButton = false }: InboxListProps) {
  const colors = paletteOf(theme);
  const [swiped, setSwiped] = useState<string | null>(null);
  const hosts = useShownHosts();
  const tab = page === "updates" ? "inbox" : page;
  const listId = inboxListId(tab, hosts.shown);
  const tabs: readonly InboxPage[] = split ? ["inbox", "updates", "snoozed", "archived"] : INBOX_TABS;
  const [tabWidth, setTabWidth] = useState(0);
  const foldTabs = sidebar && (split || hosts.multi) && tabWidth < 450;
  // A list pane under its minimum (a small window with Paseo's sidebar open) can't fit a tab beside the
  // buttons: they take a line of their own under the tabs.
  const stackActions = !sidebar && !compact && tabWidth > 0 && tabWidth < LIST_MIN;
  // At the narrowest phone width, Chat's tap target takes more space than the tabs can spare.
  const chatInToolbar = Boolean(foldTabs && tabWidth <= 340 && onOpenNavigation);
  const secondaryLabel = page === "snoozed" || page === "archived" ? TAB_LABELS[page] : undefined;
  const secondarySelected = Boolean(secondaryLabel);
  const [secondaryOpen, setSecondaryOpen] = useState(false);
  const secondaryButton = useRef<View>(null);
  useEffect(() => { if (!foldTabs) setSecondaryOpen(false); }, [foldTabs]);
  const strip = useRef<ScrollView>(null);
  const positions = useRef(new Map<string, number>());
  function reveal() {
    if (split) strip.current?.scrollTo({ x: positions.current.get(page) ?? 0, animated: false });
  }
  useEffect(reveal, [page, split]);
  const viewId = list.viewId;
  const presets = usePresets(hosts.shown, list.prefs);
  // The filter menu (wide) or sheet (phone); a long press on the Inbox tab opens it on a phone.
  // A covered Inbox can stay mounted. Open the filter on this list and save it for a remount.
  const filterKey = `inbox-filter:page:${sidebar ? "sidebar" : "screen"}:${hosts.screenHost}`;
  const [savedFilter, setSavedFilter] = useStored<FilterPage>(filterKey);
  const [filterPageState, setFilterPageState] = useState<FilterPage>(() => justFlipped() ? readDraft<FilterPage>(filterKey) ?? null : null);
  // Closing a restored sheet also clears its session state on any covered copy of the list.
  const filterPage = savedFilter === null ? null : filterPageState;
  useEffect(() => {
    if (savedFilter === null) setFilterPageState(null);
  }, [savedFilter]);
  function setFilterPage(next: FilterPage) {
    setFilterPageState(next);
    setSavedFilter(next);
  }
  const pull = usePullRefresh(list.refetch);
  const fabInset = useFabInset();
  const { rows } = list;
  // The row's or header's menu, kept across a layout flip with the snooze time being picked in it
  // (issue #187).
  const menuKey = `inbox-list:menu:${sidebar ? "sidebar" : "screen"}:${hosts.screenHost}`;
  // Every copy mounted after a flip restores it, but only the copy that owns it draws the sheet: the
  // last to mount (the top screen, drawn after the covered ones) or to open a menu by hand. Otherwise
  // a covered copy of the list (the phone home's) would open the same sheet over it.
  const [savedMenu, setSavedMenu] = useStored<StoredMenu>(menuKey);
  const [storedMenu, setStoredMenuState] = useState<StoredMenu>(() => (justFlipped() ? readDraft<StoredMenu>(menuKey) ?? null : null));
  const ownerKey = `${menuKey}#owner`;
  const [owner] = useStored<string>(ownerKey);
  const [token] = useState(() => `menu-${Math.random().toString(36).slice(2)}`);
  useEffect(() => {
    if (storedMenu) writeDraft(ownerKey, token);
    return () => {
      if (readDraft(ownerKey) === token) writeDraft(ownerKey, null);
    };
  }, []);
  useEffect(() => {
    if (savedMenu === null) setStoredMenuState(null);
  }, [savedMenu]);
  const setStoredMenu = (next: StoredMenu) => {
    setStoredMenuState(next);
    writeDraft(ownerKey, next ? token : null);
    setSavedMenu(next);
  };
  const menuRow = storedMenu?.kind === "row" ? rows.find((candidate) => candidate.key === storedMenu.rowKey) : undefined;
  const menu: Menu = storedMenu?.kind === "row" ? (menuRow ? { kind: "row", row: menuRow, stage: storedMenu.stage } : null) : storedMenu;
  function setMenu(next: Menu) {
    if (next?.kind !== "row" || next.stage !== "snooze") clearDrafts(`${menuKey}:snooze`);
    setStoredMenu(next?.kind === "row" ? { kind: "row", rowKey: next.row.key, stage: next.stage } : next);
  }
  const counts = useUnreadCounts(hosts.shown);
  // The whole inbox's, filters or not.
  const unread = !split && tab === "inbox" ? unreadCount(list.all) : counts.total;
  const { act, restore, bulk, bulkRows: bulkSome } = useInboxActions();
  // Another filter is another list: its place starts at the top, and "N new" counts matching rows only.
  const keep = useKeptPlace(viewId, rows.map((row) => row.key), list.loading, selectedKey, compact ? sidebar ? "sidebar" : "screen" : null);
  const [atTop, setAtTop] = useState(true);
  const webSearch = Boolean(onSearch) && Platform.OS === "web";
  useEffect(() => { if (webSearch) setAtTop(true); }, [viewId, webSearch]);
  const webPull = useRef<{ x: number; y: number } | null>(null);
  // Motion (issue #104): a row you archive or snooze folds away where it was (150 ms, as Multica's); a row that arrives
  // later (a new notification, Undo bringing one back) fades and rises in. The 10 s refresh brings
  // the same keys back, so it animates nothing.
  const shownRows = useLeaving(viewId, rows, (row) => row.key);
  const arrived = useArrivals(rows.map((row) => row.key), !list.loading, viewId);
  // Another filter draws its first screenful at once and the rest straight after, in a render React
  // can interrupt (mounting a few dozen rows on a slow phone is a long task otherwise).
  const drawnView = useDeferredValue(viewId);
  const drawn = drawnView === viewId ? Infinity : FIRST_SCREEN;
  const sourceKeys = hosts.shown.map(sourceKey);
  const filterContext: OptionContext = {
    sources: sourceKeys,
    catalogs: list.catalogs.bySource,
    hostLabel(key) {
      const source = parseSourceKey(key);
      return source.connection ? `${hosts.label(source.hostId)} · ${source.connection}` : hosts.label(source.hostId);
    },
  };
  const hover = useWebHover();
  const rowNodes = useRef(new Map<string, View>());
  const emptyHeading = useRef<View>(null);
  const [focused, setFocused] = useState<string | null>(null);
  const [focusRequest, setFocusRequest] = useState<{ view: string; key: string | null } | null>(null);
  const focusedRow = rows.find((row) => row.key === focused);
  const keysEnabled = Boolean(sidebarKeys && (focusedRow || (focused === "" && rows.length === 0)) && !active && !menu && !filterPage && !secondaryOpen);
  const sidebarScope = useShortcutScope("sidebar-inbox", keysEnabled);
  const keyOptions = { scope: sidebarScope, enabled: keysEnabled };

  function focusRow(key: string | null, nativeAnnouncement = false) {
    const node = (key ? rowNodes.current.get(key) : undefined) ?? emptyHeading.current;
    if (node && Platform.OS !== "web" && nativeAnnouncement) {
      const tag = findNodeHandle(node);
      if (tag !== null) AccessibilityInfo.setAccessibilityFocus(tag);
    } else node?.focus();
  }

  useEffect(() => {
    if (!focusRequest) return;
    const frame = requestAnimationFrame(() => {
      if (focusRequest.view === viewId && !active) focusRow(focusRequest.key, true);
      setFocusRequest(null);
    });
    return () => cancelAnimationFrame(frame);
  }, [focusRequest, viewId, active]);

  function moveFocus(delta: number) {
    if (!rows.length) return false;
    const index = rows.findIndex((row) => row.key === focused);
    const target = rows[index < 0 ? 0 : Math.max(0, Math.min(rows.length - 1, index + delta))];
    focusRow(target.key);
  }

  useShortcut("sidebar-inbox.next", () => moveFocus(1), keyOptions);
  useShortcut("sidebar-inbox.previous", () => moveFocus(-1), keyOptions);
  useShortcut("sidebar-inbox.archive", () => {
    if (tab !== "inbox" || !focusedRow || hosts.isStale(focusedRow.hostId)) return false;
    runRowAction(focusedRow, "archive");
  }, keyOptions);
  useShortcut("sidebar-inbox.unread", () => {
    if (tab !== "inbox" || !focusedRow || hosts.isStale(focusedRow.hostId)) return false;
    const row = focusedRow;
    void act(row, row.unread ? "read" : "unread").then((ok) => {
      if (ok) showUndoToast(
        `Marked ${row.identifier || row.title} ${row.unread ? "read" : "unread"}.`,
        () => { void act(row, row.unread ? "unread" : "read"); },
      );
    });
  }, keyOptions);
  useShortcut("sidebar-inbox.undo", () => {
    const toast = currentUndoToast();
    if (!toast) return false;
    toast.undo();
    dismissUndoToast();
  }, keyOptions);

  function open(row: HostRow) {
    keep.save();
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
      style={{ paddingVertical: space[3], paddingHorizontal: space[1], borderBottomWidth: 1, borderBottomColor: colors.divider }}
    >
      <View style={{ flexDirection: "row", alignItems: "center", gap: space[2] }}>
        <Text style={{ flex: 1, color: danger ? colors.danger : colors.text, ...font.body }}>{label}</Text>
        {shortcut ? <KeyHint action={shortcut} /> : null}
      </View>
    </Pressable>
  );

  function runRowAction(row: HostRow, action: string, until?: Until) {
    setMenu(null);
    setSwiped(null);
    if (action === "snooze" && until) act(row, "snooze", until);
    else if (action === "archive") {
      if (sidebar) {
        const next = nextAfter(rows, row.key, (candidate) => candidate.key);
        setFocusRequest({ view: viewId, key: next?.key ?? null });
      }
      void act(row, "archive").then((ok) => {
        if (!ok || !compact) return;
        const message = `Archived ${row.identifier || row.title}.`;
        showUndoToast(message, () => restore(row, "archive"));
        if (sidebar && Platform.OS === "ios") AccessibilityInfo.announceForAccessibility(message);
      });
    } else act(row, action as "read" | "unread" | "unsnooze" | "unarchive");
  }

  // One set of handlers per row key, the same across renders (so a memoised row isn't drawn again for
  // new closures), each reading the latest row and state when called.
  const live = useRef({ rows: new Map<string, HostRow>(), open, setMenu, runRowAction, setSwiped });
  live.current = { rows: new Map(rows.map((row) => [row.key, row])), open, setMenu, runRowAction, setSwiped };
  const handlers = useRef(new Map<string, RowHandlers>());
  function handlersFor(key: string): RowHandlers {
    let found = handlers.current.get(key);
    if (!found) {
      const withRow = (run: (row: HostRow) => void) => () => {
        const row = live.current.rows.get(key);
        if (row) run(row);
      };
      found = {
        ...(sidebar ? {
          focusRef(node: View | null) {
            if (node) rowNodes.current.set(key, node);
            else rowNodes.current.delete(key);
          },
          onFocus: () => setFocused(key),
          onBlur: () => setFocused((current) => current === key ? null : current),
        } : {}),
        onOpen: withRow((row) => live.current.open(row)),
        onMenu: withRow((row) => live.current.setMenu({ kind: "row", row, stage: "main" })),
        onArchive: withRow((row) => live.current.runRowAction(row, "archive")),
        onSwipeOpen: (isOpen: boolean) => live.current.setSwiped((current) => (isOpen ? key : current === key ? null : current)),
      };
      handlers.current.set(key, found);
    }
    return found;
  }

  // While filtered, a bulk action changes the rows shown only (issue #138), never on a host whose
  // plugin predates it.
  // An update that became a question stays in place, but a bulk read must never clear it.
  const scope = bulkScope(rows.filter((row) => !row.changedSide), list.catalogs.legacy);
  const scoped = split || list.filtered || prioritySeparated;
  const canRead = scope.rows.some((row) => row.unread);
  const [result, setResult] = useState<BulkResult>(null);
  // A failure stays in view on every tab until it is retried or dismissed; a success only where it ran.
  const shownResult = result && (result.view === viewId || result.failed.length) ? result : null;
  useEffect(() => {
    if (!shownResult || shownResult.failed.length) return;
    const timer = setTimeout(() => setResult((current) => (current === shownResult ? null : current)), RESULT_MS);
    return () => clearTimeout(timer);
  }, [shownResult]);
  function sendRows(kind: "read" | "archive", some: readonly HostRow[]) {
    const keptRead = kind === "read" && list.filters.unread;
    void bulkSome(kind, some).then((outcomes: BulkOutcome[]) => {
      const label = (outcome: BulkOutcome) => filterContext.hostLabel(sourceKey(outcome.source));
      const failed = outcomes.filter((outcome) => !outcome.ok);
      setResult({
        view: viewId,
        action: kind,
        text: bulkResultText(kind, outcomes.map((outcome) => ({ source: label(outcome), count: outcome.rows.length, ok: outcome.ok, error: outcome.error })), keptRead),
        failed: failed.flatMap((outcome) => outcome.rows),
        failedLabel: failed.map(label).join(", "),
      });
    });
  }
  function runBulk(action: BulkAction) {
    setMenu(null);
    if (!scoped) return bulk(action, hosts.shown);
    const some = bulkRows(scope.rows, action);
    if (some.length) sendRows(action === "read_all" ? "read" : "archive", some);
  }
  // The Updates tab's read action counts the unread rows it would send and names their sources.
  const readable = bulkRows(scope.rows, "read_all");
  const readSources = sourceKeys.filter((key) => readable.some((row) => sourceKey(sourceOf(row)) === key)).map(filterContext.hostLabel);

  function menuBody() {
    if (!menu) return null;
    if (menu.kind === "row") {
      const { row } = menu;
      if (menu.stage === "snooze") {
        // Each with when it ends, then Pick a time (issue #151); keys on wide layouts, Esc back to the actions.
        return (
          <SnoozeMenu
            theme={theme}
            compact={compact}
            variant="list"
            header={choice("‹ Back", () => setMenu({ ...menu, stage: "main" }), "Back to actions")}
            onPick={(until) => runRowAction(row, "snooze", until)}
            onClose={() => setMenu({ ...menu, stage: "main" })}
            storeKey={`${menuKey}:snooze`}
          />
        );
      }
      return (
        <View>
          {menuActions(tab, row.unread, !isNoticeId(row.issueId)).map((action) =>
            action === "snooze"
              ? choice("Snooze ▸", () => setMenu({ ...menu, stage: "snooze" }), "Snooze", false, "inbox.snooze")
              : choice(ROW_ACTION_LABELS[action], () => runRowAction(row, action), ROW_ACTION_LABELS[action], false, ROW_SHORTCUTS[action]),
          )}
          {priorityDrop && !isNoticeId(row.issueId) && !row.chatId
            ? choice("Add to Priority", () => {
              setMenu(null);
              addPriority(row, { issueId: row.issueId, identifier: row.identifier, title: row.title });
            })
            : null}
        </View>
      );
    }
    if (menu.stage === "confirm") {
      return (
        <View style={{ gap: space[3] }}>
          <Text style={{ color: colors.text, ...font.body }}>{bulkConfirmText(scoped ? scope.rows.length : rows.length, scoped)}</Text>
          <ConfirmButtons
            theme={theme}
            compact={compact}
            cancel={{ label: "Cancel", accessibilityLabel: "Cancel archive all", onPress: () => setMenu(null) }}
            confirm={{ label: scoped ? bulkLabel("archive_all", scope.rows.length) : "Archive all", accessibilityLabel: "Confirm archive all", destructive: true, onPress: () => runBulk("archive_all") }}
          />
        </View>
      );
    }
    if (scoped) {
      // "Archive 12 matching": what each would change among the rows shown; nothing to change, greyed.
      return (
        <View>
          <Text style={{ paddingBottom: space[2], color: colors.textMuted, ...font.label }}>{prioritySeparated ? "Only notifications shown in Inbox." : list.filtered ? `Only the ${rows.length} matching the filters.` : `Only tickets in ${page === "updates" ? "Updates" : "Needs me"}.`}</Text>
          {scope.skipped.map((source) => (
            <Text key={source} style={{ paddingBottom: space[2], color: colors.textMuted, ...font.label }}>
              {filterContext.hostLabel(source)} needs a plugin update for bulk actions on filtered rows; its rows stay as they are.
            </Text>
          ))}
          {INBOX_BULK_ACTIONS.map((item) => {
            const count = bulkRows(scope.rows, item.action).length;
            const label = bulkLabel(item.action, count);
            if (count === 0) return <Text key={item.action} accessibilityLabel={label} accessibilityState={{ disabled: true }} style={{ paddingVertical: space[3], paddingHorizontal: space[1], color: colors.textFaint, ...font.body, borderBottomWidth: 1, borderBottomColor: colors.divider }}>{label}</Text>;
            return choice(label, () => (bulkNeedsConfirm(item.action) ? setMenu({ kind: "header", stage: "confirm" }) : runBulk(item.action)), label, item.action === "archive_all");
          })}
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

  const empty = !split || tab !== "inbox" ? EMPTY_TEXT[tab] : page === "updates"
    ? { title: "No updates", hint: "" }
    : { title: "Nothing needs you", hint: `${counts.updates} unread ${counts.updates === 1 ? "update" : "updates"}` };
  const filteredOut = list.filtered && rows.length === 0 && list.all.length > 0;
  // A host a filter empties because it has no such value, or can't filter (an older plugin): said
  // once, quietly, under the rows.
  const notes = list.filtered && !list.loading ? quietNotes(list.filters, list.all, filterContext, list.catalogs.legacy) : [];
  for (const key of list.olderSources) notes.push(`${filterContext.hostLabel(key)} needs a plugin update to sort its updates`);
  // Hosts on an older plugin that a note says need an update: the Update button under the notes
  // (issue #189), or how to update by hand.
  const compactAction = (label: string, onPress: () => void, selected?: boolean, accessibilityLabel = label, ref?: RefObject<View | null>) => (
    <Pressable ref={ref} accessibilityRole="button" accessibilityLabel={accessibilityLabel} accessibilityState={{ selected }} aria-selected={selected} onPress={onPress} style={{ minHeight: heights.tap, flexShrink: sidebar ? 1 : 0, minWidth: 0, paddingHorizontal: sidebar ? space[2] : space[1.5], justifyContent: "center", borderRadius: radii.md, backgroundColor: selected ? colors.selected : colors.page }}>
      <Text numberOfLines={1} style={{ ...font.label, color: colors.text }}>{label}</Text>
    </Pressable>
  );
  const oldHosts = notes.some((note) => note.includes("needs a plugin update")) ? [...new Set([...[...list.catalogs.legacy, ...list.olderSources].map((key) => parseSourceKey(key).hostId), ...list.all.filter((row) => row.legacy).map((row) => row.hostId)])] : [];
  const listActions = (
    // 44 pt icon targets on a phone need no gap between them (SWE-1677: the row fits at 320).
    <View style={{ flexDirection: "row", alignItems: "center", alignSelf: stackActions ? "flex-end" : undefined, gap: compact ? 0 : space[1.5] }}>
      <Pressable accessibilityRole="button" accessibilityLabel="Create ticket" onPress={onNewIssue} style={{ padding: compact ? (heights.tap - iconSize.md) / 2 : space[1.5], borderRadius: radii.md, ...hover }}>
        <Icon name="Plus" size={iconSize.md} color={colors.textMuted} />
      </Pressable>
      {tab === "inbox" && (
        <Pressable accessibilityRole="button" accessibilityLabel="Inbox actions" onPress={() => setMenu({ kind: "header", stage: "main" })} style={{ padding: compact ? (heights.tap - iconSize.md) / 2 : space[1.5], borderRadius: radii.md }}>
          <Icon name="Ellipsis" size={iconSize.md} color={colors.textMuted} />
        </Pressable>
      )}
      {chatButton && <View style={{ marginRight: space[3] }}><HeaderChatButton theme={theme} /></View>}
      {sidebar && compact && !chatInToolbar && <ToolbarChatButton theme={theme} />}
    </View>
  );
  const heading = sidebar ? {
    ref: emptyHeading,
    onFocus: () => setFocused(""),
    onBlur: () => setFocused((current) => current === "" ? null : current),
  } : undefined;
  const tabItems = (foldTabs ? tabs.slice(0, -2) : tabs).map((value) => {
            const selected = !active && page === value;
            const label = value === "updates" ? "Updates" : value === "inbox" && split ? "Needs me" : TAB_LABELS[value];
            const count = value === "inbox" ? unread : value === "updates" ? counts.updates : 0;
            return (
              <Pressable
                key={value}
                accessibilityRole="tab"
                accessibilityLabel={`Show ${label}`}
                onLayout={({ nativeEvent }) => {
                  positions.current.set(value, nativeEvent.layout.x);
                  if (selected) reveal();
                }}
                accessibilityState={{ selected }}
                aria-selected={selected}
                onPress={() => {
                  onTab(value);
                  setSwiped(null);
                }}
                onLongPress={compact && (value === "inbox" || value === "updates") ? () => setFilterPage("root") : undefined}
                // Multica's inbox tabs: 28 high, 14/20 semibold; a phone taps a 44 pt band around them.
                style={{ height: compact ? heights.tap : heights.button, justifyContent: "center", flexShrink: foldTabs ? 1 : undefined }}
              >
                <View style={{ flexDirection: "row", alignItems: "center", gap: foldTabs ? space[0.5] : space[1], height: heights.button, paddingHorizontal: foldTabs ? space[0.5] : sidebar ? space[1] : split ? space[1.5] : space[2], borderRadius: radii.md, backgroundColor: selected ? colors.selected : "transparent", ...hover }}>
                  <Text numberOfLines={foldTabs ? 1 : undefined} style={{ flexShrink: foldTabs ? 1 : undefined, color: selected ? colors.text : colors.textMuted, ...(foldTabs ? font.label : font.body), fontWeight: weight.semibold }}>{label}</Text>
                  {count > 0 && <Text style={{ color: colors.unread, ...(foldTabs ? font.label : font.body), fontWeight: weight.semibold }}>{count}</Text>}
                  {/* The sidebar and a pane this narrow leave "n of m" to the filter line's chips: it would wrap the tabs. */}
                  {selected && list.filtered && !list.loading && !sidebar && !stackActions ? (
                    <Text accessibilityLabel={`${rows.length} of ${list.all.length} shown`} style={{ color: colors.textMuted, ...font.caption, fontVariant: ["tabular-nums"] }}>
                      {countText(rows.length, list.all.length)}
                    </Text>
                  ) : null}
                </View>
              </Pressable>
            );
          });
  return (
    <View style={{ flex: 1, backgroundColor: colors.page }}>
      {onSearch && (
        // The sidebar is narrow (Paseo's default is 320 px): one row, the labels shrink before Refresh moves.
        <View style={{ flexDirection: "row", alignItems: "center", gap: space[1], flexWrap: sidebar ? "nowrap" : "wrap", paddingHorizontal: space[2], borderBottomWidth: 1, borderBottomColor: colors.divider }}>
          {onOpenNavigation && (
            // The sidebar is the Inbox alone: its button leads to the main Multica view instead of a menu.
            // On the phone's Inbox screen the menu icon alone (SWE-1677): with its label, the row
            // wrapped at 360 and pushed Create onto a line of its own.
            <Pressable accessibilityRole="button" accessibilityLabel={sidebar ? "Issues" : "More"} accessibilityHint={sidebar ? "Open Issues, Projects and Pull requests" : "Open Multica navigation"}
              onPress={onOpenNavigation}
              style={({ pressed }) => ({ flexDirection: "row", alignItems: "center", justifyContent: "center", gap: space[1.5], flexShrink: 0, minHeight: heights.tap, minWidth: heights.tap, paddingHorizontal: sidebar ? space[2] : 0, borderWidth: 1, borderColor: colors.border, borderRadius: radii.md, backgroundColor: pressed ? colors.selected : colors.surface })}>
              {sidebar ? <Text style={{ ...font.label, color: colors.text, fontWeight: weight.semibold }}>Issues</Text> : <Icon name="Menu" size={iconSize.md} color={colors.text} />}
            </Pressable>
          )}
          {compactAction(sidebar && !chatInToolbar ? "Search tickets" : "Search", onSearch, undefined, sidebar ? "Search Multica tickets" : "Search", searchRef)}
          {onActive && compactAction(activeLabel, onActive, Boolean(active))}
          <View style={{ flex: 1, minWidth: 0 }} />
          {!(sidebar && active) && <Pressable accessibilityRole="button" accessibilityLabel="Refresh Inbox" accessibilityState={{ busy: pull.refreshing }} onPress={pull.onRefresh} style={{ width: heights.tap, height: heights.tap, flexShrink: 0, alignItems: "center", justifyContent: "center" }}>
            <Icon name="RefreshCw" size={iconSize.md} color={colors.textMuted} />
          </Pressable>}
          {/* Priority hides the tab row's actions; Chat stays one tap away there too (SWE-2696). */}
          {sidebar && compact && (active || chatInToolbar) && <ToolbarChatButton theme={theme} />}
          {!sidebar && listActions}
        </View>
      )}

      <View
        onLayout={sidebar || !compact ? (event) => setTabWidth(event.nativeEvent.layout.width) : undefined}
        style={{
          flexDirection: stackActions ? "column" : "row",
          alignItems: sidebar || !compact ? "flex-start" : "center",
          justifyContent: "space-between",
          paddingLeft: compact ? space[2] : space[3],
          paddingRight: space[1],
          paddingVertical: compact ? 0 : space[2],
          borderBottomWidth: 1,
          borderBottomColor: colors.divider,
        }}
      >
        {sidebar || !compact ? (
          // No sideways strip where a mouse can't scroll it (a sidebar, a wide layout's list pane): every
          // tab stays in view, on a second line when the pane is too narrow for one.
          <View style={{ flexDirection: "row", flexWrap: foldTabs ? "nowrap" : "wrap", flexShrink: 1, columnGap: space[0.5] }}>
            {tabItems}
            {foldTabs && (
              <Pressable ref={secondaryButton} accessibilityRole="button"
                accessibilityLabel={secondaryLabel && !active ? `Other Inbox tabs, ${secondaryLabel} selected` : "Other Inbox tabs"}
                accessibilityState={{ expanded: secondaryOpen, selected: secondarySelected && !active }}
                onPress={() => setSecondaryOpen(true)}
                style={{ minWidth: heights.tap, height: heights.tap, justifyContent: "center", flexShrink: 1 }}>
                <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "center", gap: space[0.5], paddingHorizontal: space[0.5], height: heights.button, borderRadius: radii.md, backgroundColor: secondarySelected && !active ? colors.selected : "transparent", ...hover }}>
                  <Text numberOfLines={1} style={{ flexShrink: 1, color: secondarySelected && !active ? colors.text : colors.textMuted, ...font.label, fontWeight: weight.semibold }}>{secondaryLabel ?? "Other"}</Text>
                  <Icon name="ChevronDown" size={iconSize.sm} color={colors.textMuted} />
                </View>
              </Pressable>
            )}
          </View>
        ) : (
          <ScrollView ref={strip} horizontal showsHorizontalScrollIndicator={false} style={{ flexShrink: 1, flexGrow: 0 }} onContentSizeChange={reveal} contentContainerStyle={{ gap: space[0.5] }}>
            {tabItems}
          </ScrollView>
        )}
        {(!onSearch || (sidebar && !active)) && listActions}
      </View>
      {!active && <InboxFilterBar theme={theme} compact={compact} tab={tab} prefs={list.prefs} filters={list.filters} presets={presets} rows={list.all} context={filterContext} page={filterPage} setPage={setFilterPage}
        // Updates' read action shares the filter line instead of a row of its own (SWE-1677).
        trailing={page === "updates" ? (
          <Pressable accessibilityRole="button" accessibilityLabel={markReadLabel(canRead ? readable.length : 0, readSources)} accessibilityState={{ disabled: !canRead }} disabled={!canRead} onPress={() => runBulk("read_all")}
            style={{ flexShrink: 0, minHeight: compact ? heights.tap : FILTER_ROW, justifyContent: "center", paddingHorizontal: compact ? space[2] : space[3], borderRadius: radii.md, ...hover }}>
            <Text numberOfLines={1} style={{ ...font.label, fontWeight: weight.medium, color: canRead ? colors.link : colors.textFaint }}>{markReadText(canRead ? readable.length : 0)}</Text>
          </Pressable>
        ) : undefined} />}
      {shownResult && (
        <View accessibilityLiveRegion="polite" aria-live="polite" style={{ flexDirection: "row", alignItems: "center", gap: space[2], paddingLeft: compact ? space[3] : space[3], paddingRight: space[1], minHeight: compact && shownResult.failed.length ? heights.tap : undefined, paddingVertical: space[1], borderBottomWidth: 1, borderBottomColor: colors.divider }}>
          <Text accessibilityRole="text" testID="inbox-bulk-result" style={{ flex: 1, ...font.caption, color: shownResult.failed.length ? colors.danger : colors.textMuted }}>{shownResult.text}</Text>
          {shownResult.failed.length ? (
            <Pressable accessibilityRole="button" accessibilityLabel={`Retry ${shownResult.failedLabel}`} onPress={() => sendRows(shownResult.action, shownResult.failed)}
              style={{ minHeight: compact ? heights.tap : heights.button, minWidth: compact ? heights.tap : undefined, justifyContent: "center", paddingHorizontal: space[2] }}>
              <Text style={{ ...font.label, color: colors.link, fontWeight: weight.medium }}>Retry</Text>
            </Pressable>
          ) : null}
          <Pressable accessibilityRole="button" accessibilityLabel="Dismiss result" onPress={() => setResult(null)}
            style={{ width: compact ? heights.tap : heights.button, height: compact ? heights.tap : heights.button, alignItems: "center", justifyContent: "center" }}>
            <Icon name="X" size={iconSize.sm} color={colors.textMuted} />
          </Pressable>
        </View>
      )}
      <View style={{ flex: 1 }}>
      <View style={{ flex: 1 }} pointerEvents={active ? "none" : "auto"} accessibilityElementsHidden={Boolean(active)} importantForAccessibility={active ? "no-hide-descendants" : "auto"} aria-hidden={Boolean(active)}>
      <ScrollView
        ref={keep.scrollRef}
        style={webSearch ? ({ flex: 1, touchAction: atTop ? "pan-down pinch-zoom" : "pan-y pinch-zoom" } as ViewStyle) : { flex: 1 }}
        keyboardShouldPersistTaps="handled"
        refreshControl={<RefreshControl refreshing={onSearch ? false : pull.refreshing} onRefresh={onSearch ?? pull.onRefresh} tintColor={colors.textMuted} />}
        {...(onSearch && webSearch ? {
          onTouchStart: (event: import("react-native").GestureResponderEvent) => {
            const { touches } = event.nativeEvent;
            const touch = touches[0];
            webPull.current = keep.atTop() && touches.length === 1 && touch && touch.pageX > 32 ? { x: touch.pageX, y: touch.pageY } : null;
          },
          onTouchCancel: () => { webPull.current = null; },
          onTouchEnd: (event: import("react-native").GestureResponderEvent) => {
            const start = webPull.current;
            webPull.current = null;
            const touch = event.nativeEvent.changedTouches[0];
            if (!start || !touch) return;
            const dy = touch.pageY - start.y;
            if (dy >= 64 && dy > Math.abs(touch.pageX - start.x) * 1.5) onSearch();
          },
        } : {})}
        contentContainerStyle={{ paddingBottom: Math.max(space[6], fabInset), minHeight: keep.minHeight }}
        scrollEventThrottle={32}
        onScroll={(event) => {
          keep.onScroll(event);
          if (webSearch && atTop !== keep.atTop()) setAtTop(keep.atTop());
        }}
        onLayout={keep.onViewport}
        onContentSizeChange={keep.onContent}
      >
        {list.errors.filter((error) => !hosts.isStale(error.hostId)).map((error) => (
          <ListError key={error.hostId} theme={theme} where={hosts.multi ? hosts.label(error.hostId) : null} host={hosts.label(error.hostId)} message={error.message} onRetry={() => void list.refetch()} />
        ))}
        {list.loading && rows.length === 0 && <ListSkeleton theme={theme} />}
        {!list.loading && rows.length === 0 && list.errors.length < Math.max(1, hosts.shown.length) &&
          (filteredOut ? (
            <ListEmpty theme={theme} title={FILTERED_EMPTY.title} heading={heading} action={{ label: FILTERED_EMPTY.action, onPress: () => list.prefs.choose(null, EMPTY_FILTERS) }} />
          ) : (
            <ListEmpty theme={theme} title={empty.title} hint={empty.hint} heading={heading} />
          ))}
        {notes.length && rows.length === 0 ? <QuietNotes theme={theme} notes={notes} /> : null}
        {oldHosts.length && rows.length === 0 ? <HostUpdateHint theme={theme} compact={compact} hostIds={oldHosts} /> : null}
        {shownRows.rows.slice(0, drawn).map(({ item: row, leaving }) => (
          // Each row reads its own host's data (its PR chips).
          <Collapse key={row.key} testID={leaving ? "leaving-row" : undefined} open={!leaving} ms={duration.base} onClosed={() => shownRows.gone(row.key)}>
          <Arrive animate={arrived.has(row.key)}>
          <View onLayout={leaving ? undefined : (event) => keep.onRow(row.key, event.nativeEvent.layout.y, event.nativeEvent.layout.height)} pointerEvents={leaving ? "none" : "auto"}>
          <SourceProvider source={sourceOf(row)}>
          <StaleRow stale={hosts.isStale(row.hostId)}>
          <View style={{ flexDirection: "row", alignItems: "center", ...(compact ? { borderBottomWidth: 1, borderBottomColor: colors.divider } : null) }}>
          <View style={{ flex: 1, minWidth: 0 }}>
          <InboxRowView
            theme={theme}
            row={row}
            hostTag={hosts.multi ? hosts.label(row.hostId) : null}
            hostTagId={row.hostId}
            compact={compact}
            selected={selectedKey === row.key}
            swipeable={compact && tab === "inbox"}
            swipeOpen={swiped === row.key}
            {...handlersFor(row.key)}
          />
          </View>
          {priorityDrop && !isNoticeId(row.issueId) && !row.chatId ? (
            // One trailing target per compact row (SWE-1677): a tap opens the row's actions, Add to
            // Priority among them; a drag still drops it on Priority.
            <PriorityHandle theme={theme} title={row.title} drop={priorityDrop} onTap={handlersFor(row.key).onMenu}
              add={() => addPriority(row, { issueId: row.issueId, identifier: row.identifier, title: row.title })} />
          ) : compact ? (
            <Pressable accessibilityRole="button" accessibilityLabel={`Actions for ${row.title}`} onPress={handlersFor(row.key).onMenu}
              style={{ width: heights.tap, minHeight: heights.tap, alignItems: "center", justifyContent: "center" }}>
              <Icon name="Ellipsis" size={iconSize.md} color={colors.textMuted} />
            </Pressable>
          ) : null}
          </View>
          </StaleRow>
          </SourceProvider>
          </View>
          </Arrive>
          </Collapse>
        ))}
        {notes.length && rows.length > 0 ? <QuietNotes theme={theme} notes={notes} /> : null}
        {oldHosts.length && rows.length > 0 ? <HostUpdateHint theme={theme} compact={compact} hostIds={oldHosts} /> : null}
      </ScrollView>
      <Fade show={keep.fresh > 0} appear pointerEvents="box-none" style={{ position: "absolute", top: 8, left: 0, right: 0, alignItems: "center" }}>
        <View pointerEvents="box-none" style={{ alignItems: "center" }}>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={`Show ${keep.fresh} new ${keep.fresh === 1 ? "notification" : "notifications"}`}
            hitSlop={8}
            onPress={() => {
              resetOrder(listId);
              resetKept(listId);
              keep.toTop();
            }}
            style={({ pressed }) => ({ flexDirection: "row", alignItems: "center", gap: space[1.5], paddingHorizontal: space[3], paddingVertical: space[1.5], borderRadius: radii.bubble, backgroundColor: pressed ? colors.pressed : colors.surface, borderWidth: 1, borderColor: colors.border, ...hover })}
          >
            <Icon name="ArrowUp" size={iconSize.sm} color={colors.link} />
            <Text style={{ color: colors.link, ...font.label, fontWeight: weight.semibold }}>{Math.max(1, keep.fresh)} new</Text>
          </Pressable>
        </View>
      </Fade>
      </View>
      {active && <View style={{ position: "absolute", top: 0, right: 0, bottom: 0, left: 0, backgroundColor: colors.page }}>{active}</View>}
      </View>
      {compact && <UndoToastRow theme={theme} compact sidebar={sidebar} />}
      {foldTabs && (
        <Modal title="Other Inbox tabs" open={secondaryOpen} onOpenChange={setSecondaryOpen}>
          <Modal.Content>
            {(["snoozed", "archived"] as const).map((value) => (
              <Pressable key={value} accessibilityRole="button" accessibilityLabel={`Show ${TAB_LABELS[value]}`}
                accessibilityState={{ selected: page === value && !active }}
                onPress={() => {
                  setSecondaryOpen(false);
                  onTab(value);
                  setSwiped(null);
                  requestAnimationFrame(() => secondaryButton.current?.focus());
                }}
                style={{ minHeight: heights.tap, justifyContent: "center", paddingHorizontal: space[2], borderRadius: radii.md, backgroundColor: page === value && !active ? colors.selected : colors.page }}>
                <Text style={{ ...font.body, color: colors.text }}>{TAB_LABELS[value]}</Text>
              </Pressable>
            ))}
          </Modal.Content>
        </Modal>
      )}
      <Modal title={menu?.kind === "row" ? menu.row.title : "Inbox"} open={menu !== null && owner === token} onOpenChange={(isOpen) => !isOpen && setMenu(null)}>
        <Modal.Content>{menuBody()}</Modal.Content>
      </Modal>
    </View>
  );
}

// Rows enough to fill a tall screen, drawn first when the filter changes.
const FIRST_SCREEN = 16;

// How long a bulk action's result stays when nothing failed.
const RESULT_MS = 10_000;

// Wide layouts: the filter line's own height.
const FILTER_ROW = FILTER_BAR_HEIGHT;

// Keeps what is on screen still while rows come in above it (a newer event's ticket at the top):
// the first row in view stays at the same height on screen, the list scrolls by what was added,
// and "N new" floats over the list until you scroll up to them or tap it. A row you archive or
// snooze still closes up as before.
//
// Undo (issue #151) is the exception: the row it brings back is not "new", and when it goes back just
// above the first row in view it takes that row's place on screen, so you see it. The open row
// (wide layouts: J / K, Undo, a click) is scrolled into view when it isn't.
const compactOffsets = new Map<string, number>();

function useKeptPlace(listId: string, keys: readonly string[], loading: boolean, selectedKey: string | null, surface: string | null) {
  const offsetKey = surface ? `${surface}:${listId}` : null;
  const restoreOffset = useRef(offsetKey ? compactOffsets.get(offsetKey) ?? 0 : 0);
  const needsRestore = useRef(restoreOffset.current > 0);
  const scrollRef = useRef<ScrollView>(null);
  const rows = useRef(new Map<string, { y: number; height: number }>());
  const y = useRef(0);
  const viewport = useRef(0);
  const content = useRef(0);
  const anchor = useRef<{ key: string; offset: number } | null>(null);
  const shown = useRef<Set<string> | null>(null);
  const [fresh, setFresh] = useState<string[]>([]);
  const [spare, setSpare] = useState(0);
  const pending = useRef(false);
  const order = useRef(keys);
  order.current = keys;
  // Another tab (or set of hosts) is another list: start again at its top.
  const keptFor = useRef(listId);
  // Where the last list was scrolled to: at its top already, no scrollTo (on the web it forces a layout
  // in the middle of switching filters).
  const leftAt = useRef(0);
  if (keptFor.current !== listId) {
    keptFor.current = listId;
    rows.current = new Map();
    anchor.current = null;
    shown.current = null;
    leftAt.current = y.current;
    y.current = 0;
    restoreOffset.current = offsetKey ? compactOffsets.get(offsetKey) ?? 0 : 0;
    needsRestore.current = restoreOffset.current > 0;
  }
  useEffect(() => {
    setFresh([]);
    setSpare(0);
    if (needsRestore.current) hold();
    else if (leftAt.current > 0) scrollRef.current?.scrollTo({ y: 0, animated: false });
    leftAt.current = 0;
  }, [listId]);

  function restorePlace() {
    if (!needsRestore.current || loading || !viewport.current || !content.current) return;
    const target = Math.min(restoreOffset.current, Math.max(0, content.current - viewport.current));
    needsRestore.current = false;
    y.current = target;
    scrollRef.current?.scrollTo({ y: target, animated: false });
    measureAnchor();
  }

  // Where each row is now. Worked out from the order and the rows' heights, because a row that only
  // moves down doesn't report it (on the web, layout events come from size changes).
  function positions() {
    const at = new Map<string, number>();
    const first = order.current.find((key) => rows.current.has(key));
    let top = first ? rows.current.get(first)!.y : 0;
    for (const key of order.current.slice(0, first ? order.current.indexOf(first) : 0)) top -= rows.current.get(key)?.height ?? 0;
    for (const key of order.current) {
      at.set(key, top);
      top += rows.current.get(key)?.height ?? 0;
    }
    return at;
  }

  function measureAnchor() {
    const at = positions();
    const first = order.current.find((key) => {
      const row = rows.current.get(key);
      return row && at.get(key)! + row.height > y.current + 1;
    });
    anchor.current = first ? { key: first, offset: at.get(first)! - y.current } : null;
  }

  function hold() {
    if (pending.current) return;
    pending.current = true;
    setTimeout(() => {
      pending.current = false;
      if (needsRestore.current) return restorePlace();
      const kept = anchor.current;
      const at = kept ? positions().get(kept.key) : undefined;
      if (!kept || at === undefined || !rows.current.has(kept.key)) return measureAnchor();
      const target = at - kept.offset;
      if (Math.abs(target - y.current) < 1) return;
      // The list may be too short to scroll that far yet: make room, and come back once it has.
      const room = Math.max(0, content.current - viewport.current);
      if (target > room) setSpare(target + viewport.current);
      else {
        scrollRef.current?.scrollTo({ y: target, animated: false });
        y.current = target;
      }
    }, 0);
  }

  // New keys above the row in view are the "new" ones.
  useEffect(() => {
    if (loading) return;
    const before = shown.current;
    shown.current = new Set(keys);
    if (!before) return;
    const added = keys.filter((key) => !before.has(key));
    // A row Undo put back just above the first row in view takes its place on screen.
    const restored = added.filter((key) => isPlacedBack(key));
    for (const key of restored) {
      const kept = anchor.current;
      if (kept && keys[keys.indexOf(key) + 1] === kept.key) anchor.current = { key, offset: kept.offset };
    }
    const kept = anchor.current?.key;
    const above = kept ? keys.slice(0, keys.indexOf(kept)) : [];
    const arrived = added.filter((key) => above.includes(key) && !restored.includes(key));
    setFresh((current) => {
      const next = [...new Set([...current, ...arrived])].filter((key) => keys.includes(key));
      return next.length === current.length && next.every((key, index) => key === current[index]) ? current : next;
    });
  }, [keys.join("\n"), loading]);

  // The open row in view: once it is selected and once it has a place (a restored row arrives later).
  const selectedShown = selectedKey !== null && keys.includes(selectedKey);
  const revealed = useRef<string | null>(null);
  function reveal() {
    if (!selectedKey || revealed.current === selectedKey) return;
    const row = rows.current.get(selectedKey);
    const top = positions().get(selectedKey);
    if (!row || top === undefined || viewport.current === 0) return;
    revealed.current = selectedKey;
    const bottom = top + row.height;
    const target = top < y.current ? top : bottom > y.current + viewport.current ? bottom - viewport.current : null;
    if (target === null) return;
    scrollRef.current?.scrollTo({ y: Math.max(0, target), animated: false });
    y.current = Math.max(0, target);
    measureAnchor();
  }
  useEffect(() => {
    if (!selectedShown) revealed.current = null;
    else setTimeout(reveal, 0);
  }, [selectedKey, selectedShown]);

  return {
    scrollRef,
    atTop: () => y.current <= 1,
    save() {
      if (!offsetKey) return;
      if (!compactOffsets.has(offsetKey) && compactOffsets.size >= 24) compactOffsets.delete(compactOffsets.keys().next().value!);
      compactOffsets.set(offsetKey, Math.max(0, y.current));
    },
    minHeight: spare || undefined,
    fresh: fresh.length,
    onRow(key: string, rowY: number, height: number) {
      rows.current.set(key, { y: rowY, height });
      if (!anchor.current) measureAnchor();
      else hold();
      if (key === selectedKey && revealed.current !== key) setTimeout(reveal, 0);
    },
    onScroll(event: { nativeEvent: { contentOffset: { y: number } } }) {
      if (needsRestore.current) return;
      y.current = event.nativeEvent.contentOffset.y;
      measureAnchor();
      // Back at the top: the new rows are in view.
      if (y.current <= 1 && fresh.length) {
        setFresh([]);
        setSpare(0);
      }
    },
    onViewport(event: { nativeEvent: { layout: { height: number } } }) {
      viewport.current = event.nativeEvent.layout.height;
      if (needsRestore.current) hold();
    },
    onContent(_width: number, height: number) {
      content.current = height;
      hold();
    },
    toTop() {
      setFresh([]);
      setSpare(0);
      scrollRef.current?.scrollTo({ y: 0, animated: true });
    },
  };
}

// "Build box has no label “bug”": why a host shows nothing under these filters, in faint text.
function QuietNotes({ theme, notes }: { theme: PluginTheme; notes: readonly string[] }) {
  const colors = paletteOf(theme);
  return (
    <View accessibilityLabel={notes.join(". ")} style={{ paddingHorizontal: space[4], paddingVertical: space[3], gap: space[1], alignItems: "center" }}>
      {notes.map((note) => (
        <Text key={note} style={{ color: colors.textMuted, ...font.caption, textAlign: "center" }}>
          {note}
        </Text>
      ))}
    </View>
  );
}

interface RowHandlers {
  focusRef?(node: View | null): void;
  onFocus?(): void;
  onBlur?(): void;
  onOpen(): void;
  onMenu(): void;
  onArchive(): void;
  onSwipeOpen(open: boolean): void;
}
