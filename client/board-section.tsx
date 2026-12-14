import { usePullRefresh } from "./pull-refresh";
import type { PluginTheme } from "@getpaseo/plugin";
import type { PluginScreenProps } from "@getpaseo/plugin/client";
import { sourceKey, useKey, useRpc, useSource } from "./source";
import { useIssuesLoader } from "./issues-query";
import { Icon, ScrollView as HostScrollView, useToast } from "@getpaseo/plugin/client/ui";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { Pressable, RefreshControl, Switch, Text, View, type ScrollView } from "react-native";
import { isOfflineError } from "./host-error";
import { ListSkeleton } from "./skeleton";
import { rememberTicketHint } from "./ticket-hint";
import { HostDownBanner, ListEmpty, ListError, StaleRow } from "./list-state";
import { useIsLocal } from "./local";
import { type BoardViewName, type IssueCard, setStatusRpc as setIssueStatusRpc, statusesRpc, pinsRpc, setPinRpc, treeRpc } from "../shared/contracts";
import { AssigneeFilterButton, useAssigneeFilter, useMe } from "./assignee-chips";
import { ViewSwitcher, WorkingChip } from "./board-controls";
import { agentEmojiFor, applyView, busiestAgent, waitingCount, workingCount } from "./views";
import { BoardView, type BoardViewProps } from "./board-view";
import { createPager, usePagerLimit, type Pager } from "./board-pager";
import { CreateTicketDialog } from "./create-ticket";
import { closeNewIssue, openNewIssue, useNewIssueOpen } from "./new-issue-draft";
import { formatTime } from "./format";
import { KeyboardAwareScrollView, KeyboardAwareView } from "./keyboard";
import { useLiveUpdates } from "./live";
import { StarIcon } from "./star";
import { statusForColumn } from "./statuses";
import { BOARD_PREFILL, BOARD_STEP, BOARD_TRICKLE, COLUMN_LABELS, firstPage, PREFILL_QUIET_MS, restoreLimit } from "./board";
import { HostTag } from "./host-tag";
import { useUnreadCounts } from "./inbox-data";
import { useShownHosts } from "./hosts";
import { parseSelection, Picker, projectIdsFor, selectionKey, selectionLabel, type Selection } from "./picker";
import { useUpdateViewPrefs, useViewPrefs } from "./view-prefs";
import { font, heights, iconSize, radii, space, weight } from "./tokens";
import { paletteOf } from "./palette";
import { HeaderChatButton, useFabInset } from "./chat-panel";
import { SCREEN_BAR_HEIGHT } from "./screen-bar";
import { perfMark } from "./perf";

// With less room the header uses compact Inbox and Working buttons and drops pins and the Done label.
const TIGHT_HEADER = 740;

// Polling only when the host can't stream live updates (see client/live.ts).
const REFRESH_INTERVAL_MS = 30_000;

// A ticket to show: its id and the board selection (scope) it was opened from.
export interface DialogTarget {
  scope: string;
  issueId: string;
  // The ticket key and title, for a phone screen title.
  identifier?: string;
  title?: string;
}

interface BoardSectionProps {
  onInbox(): void;
  theme: PluginTheme;
  layout: PluginScreenProps["layout"];
  // Shows a ticket of this board: its own screen on a phone, a full page on wide layouts.
  onShowTicket(target: DialogTarget): void;
  // Bumped by the Projects shortcut.
  pickerRequest?: number;
  // Called once the board has acted on them, so a later visit doesn't act again.
  onRequestsDone?(): void;
  // False while a wide layout keeps the board, hidden, under another section or a ticket (issue
  // #135), so coming back draws nothing new: it fetches nothing and draws no more cards meanwhile.
  shown?: boolean;
}

// Where each board was scrolled and how many cards a column drew, by host, selection and view, so
// coming back from a ticket finds it as it was (issue #128). For this session only.
// requestIdleCallback where the platform has it (browsers, React Native); a short timer otherwise.
const idleGlobal = globalThis as { requestIdleCallback?: (callback: () => void, options?: { timeout: number }) => number; cancelIdleCallback?: (handle: number) => void };
const idleApi = idleGlobal.requestIdleCallback && idleGlobal.cancelIdleCallback ? { request: idleGlobal.requestIdleCallback.bind(globalThis), cancel: idleGlobal.cancelIdleCallback.bind(globalThis) } : null;

// On a wide board each column scrolls on its own (issue #154): `ys` holds where each was, by category.
const boardMemory = new Map<string, { y: number; x: number; limit: number; ys: Record<string, number> }>();

// The deepest any column was scrolled: how many cards coming back needs at once.
const deepest = (memory: { y: number; ys: Record<string, number> }) => Math.max(memory.y, ...Object.values(memory.ys));

// Keep the merged count independent of this board's project, host and view filters.
function BoardInbox({ theme, compact, tight, onInbox }: Pick<BoardSectionProps, "theme" | "onInbox"> & { compact: boolean; tight?: boolean }) {
  const colors = paletteOf(theme);
  const { total } = useUnreadCounts(useShownHosts().shown);
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`Inbox, ${total} unread`}
      onPress={onInbox}
      style={({ pressed }) => ({
        flexDirection: "row",
        alignItems: "center",
        height: compact ? heights.tap : heights.button,
        paddingHorizontal: tight ? space[1] : space[2],
        gap: space[1.5],
        borderRadius: radii.md,
        backgroundColor: pressed ? colors.pressed : "transparent",
      })}
    >
      <Icon name="Inbox" size={iconSize.md} color={colors.textMuted} />
      {!tight && <Text style={{ ...(compact ? font.body : font.label), color: colors.text }}>Inbox</Text>}
      {total > 0 && <Text style={{ ...font.caption, color: colors.unread, fontWeight: weight.semibold }}>{total}</Text>}
    </Pressable>
  );
}

export function BoardSection({ theme, layout, onInbox, onShowTicket, pickerRequest, onRequestsDone, shown = true }: BoardSectionProps) {
  const qk = useKey();
  const colors = paletteOf(theme);
  const prefs = useViewPrefs();
  const updateViewPrefs = useUpdateViewPrefs();
  const hosts = useShownHosts();
  const source = useSource();
  const selection = parseSelection(prefs.prefs.selection);
  const [showDone, setShowDone] = useState(false);
  const [headerWidth, setHeaderWidth] = useState(0);

  const liveUpdates = useLiveUpdates();
  const poll = liveUpdates.live ? false : REFRESH_INTERVAL_MS;
  const getTree = useRpc(treeRpc);
  const getIssues = useIssuesLoader();
  const listStatuses = useRpc(statusesRpc);
  const setIssueStatus = useRpc(setIssueStatusRpc);
  const getPins = useRpc(pinsRpc);
  const setPin = useRpc(setPinRpc);
  const queryClient = useQueryClient();
  const toast = useToast();
  const scrollRef = useRef<ScrollView>(null);
  // null: closed. category: the board column whose + opened it (null for the header +).
  // Kept outside the component (new-issue-draft.ts) so a rotation that redraws the screen in the
  // other layout finds the form still open, with what was typed.
  const creatingOpen = useNewIssueOpen<{ category: string | null }>(`board:${sourceKey(source)}`);
  const creating = creatingOpen?.meta ?? null;
  const setCreating = (next: { category: string | null } | null) => {
    if (!next) return closeNewIssue(`board:${sourceKey(source)}`);
    openNewIssue(`board:${sourceKey(source)}`, `board:${sourceKey(source)}:${next.category ?? ""}:${selection.kind === "project" ? selection.id : ""}`, next);
  };
  const showTicket = onShowTicket;
  // Paging and scroll memory (issue #128).
  const memoryKey = `${sourceKey(source)}|${prefs.prefs.selection}|${prefs.prefs.boardView}`;
  const remembered = useRef(boardMemory.get(memoryKey));
  const pagerRef = useRef<Pager | null>(null);
  pagerRef.current ??= createPager(remembered.current ? restoreLimit(deepest(remembered.current), remembered.current.limit) : firstPage(layout.compact));
  const pager = pagerRef.current;
  const scrollY = useRef(remembered.current?.y ?? 0);
  const scrollX = useRef(remembered.current?.x ?? 0);
  const columnYs = useRef<Record<string, number>>({ ...(remembered.current?.ys ?? {}) });
  // Bumped when another selection or view sends a wide board's columns back to their own places.
  const [restoreSeq, setRestoreSeq] = useState(0);
  const restoreY = useRef(remembered.current?.y ?? 0);
  const moreRef = useRef<(() => void) | null>(null);
  const askedAt = useRef(0);
  const viewportHeight = useRef(0);
  useEffect(() => {
    // Another selection or view starts at the top with one page per column.
    const saved = boardMemory.get(memoryKey);
    if (saved === remembered.current) return;
    remembered.current = saved;
    const start = saved ? restoreLimit(deepest(saved), saved.limit) : firstPage(layout.compact);
    pager.wanted = start;
    pager.set(start);
    restoreY.current = saved?.y ?? 0;
    scrollY.current = saved?.y ?? 0;
    scrollX.current = saved?.x ?? 0;
    columnYs.current = { ...(saved?.ys ?? {}) };
    if (!saved) scrollRef.current?.scrollTo({ y: 0, animated: false });
    setRestoreSeq((seq) => seq + 1);
  }, [memoryKey]);
  useEffect(() => () => void boardMemory.set(memoryKey, { y: scrollY.current, x: scrollX.current, limit: pager.get(), ys: { ...columnYs.current } }), [memoryKey]);
  // A wide board's column scrolled: kept for coming back, and the idle fill waits for it to sit still.
  const onColumnScroll = useCallback((category: string, y: number) => {
    columnYs.current[category] = y;
    pager.lastScroll = Date.now();
  }, []);
  // Hidden under another section, a browser may drop the scroll (no layout box): shown again, the
  // board goes back to where it was before it paints.
  const wasShown = useRef(shown);
  useLayoutEffect(() => {
    if (shown && !wasShown.current && scrollY.current > 0) scrollRef.current?.scrollTo({ y: scrollY.current, animated: false });
    wasShown.current = shown;
  }, [shown]);
  // BOARD_STEP more per column, drawn BOARD_TRICKLE a frame, so scrolling keeps its frame rate.
  const showMore = useCallback(() => {
    pager.wanted = Math.max(pager.wanted, pager.get()) + BOARD_STEP;
    if (pager.pump !== null) return;
    const step = () => {
      const next = Math.min(pager.wanted, pager.get() + BOARD_TRICKLE);
      pager.set(next);
      pager.pump = next < pager.wanted ? requestAnimationFrame(step) : null;
    };
    pager.pump = requestAnimationFrame(step);
  }, []);
  useEffect(
    () => () => {
      if (pager.pump !== null) cancelAnimationFrame(pager.pump);
    },
    [],
  );

  // Hidden, the board's queries are idle: a live update marks them stale, and they refetch when it shows again.
  const pins = useQuery({ queryKey: qk("pins"), queryFn: () => getPins({}), refetchInterval: poll, enabled: shown });
  const pinnedIds = new Set(pins.data?.projectIds ?? []);
  const togglePin = useMutation({
    mutationFn: (projectId: string) => setPin({ projectId, pinned: !pinnedIds.has(projectId) }),
    onSuccess: (data) => queryClient.setQueryData(qk("pins"), data),
    onError: (failure: Error) => toast.error(`Couldn't update favorites: ${failure.message}`),
  });

  const tree = useQuery({ queryKey: qk("tree"), queryFn: () => getTree({}), refetchInterval: poll, enabled: shown });
  // All projects or one project need no tree, so the tickets load beside it, not after it (issue #135).
  const projectIds = selection.kind === "all" ? null : selection.kind === "project" ? [selection.id] : tree.data ? projectIdsFor(tree.data, selection) : undefined;
  const issues = useQuery({
    queryKey: qk("issues", selectionKey(selection)),
    queryFn: () => getIssues({ projectIds: projectIds ?? null }),
    enabled: shown && projectIds !== undefined && prefs.ready,
    refetchInterval: poll,
  });

  // While hidden the board keeps drawing the tickets it had (performance round 3): the ticket on top
  // shares this list's query and refetches it on each live update, which would otherwise redraw the
  // changed cards under it. Shown again, it takes the latest at once.
  const frozen = useRef(issues.data);
  if (shown || frozen.current === undefined) frozen.current = issues.data;
  const boardData = frozen.current;
  if (boardData) perfMark("boardData");
  const me = useMe();
  const visibleIssues = useAssigneeFilter(boardData, me);
  const view = prefs.prefs.boardView;
  const setView = (next: BoardViewName) => updateViewPrefs({ boardView: next });
  const boardIssues = visibleIssues && me ? applyView(visibleIssues, view, me) : undefined;

  const working = visibleIssues ? workingCount(visibleIssues) : 0;
  const waiting = visibleIssues ? waitingCount(visibleIssues) : 0;
  const workingAgent = visibleIssues ? busiestAgent(visibleIssues) : undefined;
  const active = issues;
  const error = tree.error ?? active.error;
  // A board with nothing on it says how to start: on a local connection a ticket is a workspace in a
  // Paseo project, so with no projects the first step is in Paseo itself (the SDK can't open that
  // flow). Only for the unfiltered board: a project or folder with no tickets keeps its columns.
  const local = useIsLocal();
  const noProjects = tree.data ? tree.data.unfiled.length === 0 && tree.data.folders.every((folder) => folder.projects.length === 0) : false;
  const emptyBoard = boardData?.length === 0 && selection.kind === "all" && !error;

  useEffect(() => {
    if (pickerRequest) onRequestsDone?.();
  }, [pickerRequest]);

  async function moveToColumn(issue: IssueCard, category: string) {
    const statuses = await queryClient.fetchQuery({
      queryKey: qk("statuses", issue.projectId),
      queryFn: () => listStatuses({ projectId: issue.projectId }),
      staleTime: 5 * 60_000,
    });
    const key = statusForColumn(statuses, category);
    if (!key) {
      toast.error(`This project's workflow has no ${COLUMN_LABELS[category] ?? category} status.`);
      return;
    }
    const name = statuses.find((status) => status.key === key)?.name ?? key;
    const issuesKey = qk("issues", selectionKey(selection));
    queryClient.setQueryData<IssueCard[]>(issuesKey, (current) =>
      current?.map((card) => (card.id === issue.id ? { ...card, statusCategory: category, statusKey: key, statusName: name } : card)),
    );
    try {
      await setIssueStatus({ issueId: issue.id, status: key });
    } catch (error) {
      toast.error(`Couldn't move ${issue.identifier}: ${(error as Error).message}`);
    }
    void queryClient.invalidateQueries({ queryKey: issuesKey });
  }

  function openIssue(issueId: string) {
    const card = boardData?.find((issue) => issue.id === issueId);
    if (card) rememberTicketHint(issueId, { identifier: card.identifier, title: card.title });
    showTicket({ issueId, scope: selectionKey(selection), ...(card ? { identifier: card.identifier, title: card.title } : {}) });
  }
  // Stable for the memoised cards.
  const openRef = useRef(openIssue);
  openRef.current = openIssue;
  const onOpenIssue = useCallback((issueId: string) => openRef.current(issueId), []);

  function select(next: Selection) {
    updateViewPrefs({ selection: selectionKey(next), lastTicket: null });
  }

  const fabInset = useFabInset();
  // A pull lists every ticket again on the host, not just what its copy says changed.
  const refresh = () =>
    Promise.all([
      tree.refetch(),
      projectIds === undefined ? active.refetch() : getIssues({ projectIds: projectIds ?? null, fresh: true }).then((fresh) => queryClient.setQueryData(qk("issues", selectionKey(selection)), fresh)),
    ]);
  const pull = usePullRefresh(refresh);
  const refreshRef = useRef(pull.onRefresh);
  refreshRef.current = pull.onRefresh;
  const columnRefresh = useMemo(() => ({ refreshing: pull.refreshing, onRefresh: () => refreshRef.current() }), [pull.refreshing]);

  const newButton = (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel="New ticket"
      onPress={() => setCreating({ category: null })}
      hitSlop={layout.compact ? 8 : 4}
      style={({ pressed }) => ({ height: heights.button, width: heights.button, alignItems: "center", justifyContent: "center", borderRadius: radii.md, backgroundColor: pressed ? colors.pressed : "transparent" })}
    >
      <Icon name="Plus" size={layout.compact ? iconSize.lg : iconSize.md} color={colors.textMuted} />
    </Pressable>
  );
  const tight = headerWidth > 0 && headerWidth < TIGHT_HEADER;
  const workingChip = (
    <WorkingChip
      theme={theme}
      count={working}
      waiting={waiting}
      agentName={workingAgent && (agentEmojiFor(visibleIssues ?? [], workingAgent) ?? workingAgent)}
      selected={view === "working"}
      compact={layout.compact || tight}
      onPress={() => setView(view === "working" ? "all" : "working")}
    />
  );
  // When the board last loaded: the filter's hint and the top of its dialog, not a line of its own.
  const updated = active.dataUpdatedAt > 0 && !error ? `Updated ${formatTime(active.dataUpdatedAt)}` : undefined;
  const filterButton = boardData && me ? <AssigneeFilterButton theme={theme} issues={boardData} me={me} updated={updated} /> : null;
  const favorites =
    pinnedIds.size > 0 && tree.data ? (
      <HostScrollView horizontal keyboardShouldPersistTaps="handled" showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: space[1.5], alignItems: "center", paddingHorizontal: layout.compact ? space[2] : 0, paddingVertical: layout.compact ? space[1] : 0 }}>
        {[...pinnedIds].map((projectId) => {
          const selected = selection.kind === "project" && selection.id === projectId;
          const name = selectionLabel(tree.data, { kind: "project", id: projectId });
          return (
            <Pressable
              key={projectId}
              accessibilityRole="button"
              accessibilityLabel={`Show pinned project ${name}`}
              accessibilityState={{ selected }}
              onPress={() => select({ kind: "project", id: projectId })}
              style={{
                flexDirection: "row",
                alignItems: "center",
                gap: space[1],
                paddingHorizontal: space[2],
                height: heights.chip,
                borderRadius: radii.full,
                borderWidth: 1,
                borderColor: selected ? colors.selectedBorder : colors.border,
                backgroundColor: selected ? colors.selected : colors.surface,
              }}
            >
              <StarIcon filled size={iconSize.xs} color={colors.star} />
              <Text numberOfLines={1} style={{ color: colors.text, maxWidth: 180, ...(layout.compact ? font.label : font.caption) }}>
                {name}
              </Text>
            </Pressable>
          );
        })}
      </HostScrollView>
    ) : null;

  const hostTag = hosts.multi ? <HostTag theme={theme} label={hosts.label(source.hostId)} hostId={source.hostId} /> : null;

  // Wide layouts (issue #111): one 44 px row above the columns, like Multica's, holding every control:
  // the project picker (as wide as its name), its star, the view, the filter and the pinned projects
  // (scrolling sideways when there are many) on the left; the host, the working chip, New, Done and
  // the Chat button on the right. It stays put while the board scrolls.
  // Squeezed (the chat panel open beside a narrow window), the pinned projects and the word "Done"
  // give way first, so the picker keeps its name.
  const wideHeader = (
    <View
      onLayout={(event) => setHeaderWidth(Math.round(event.nativeEvent.layout.width))}
      style={{ flexDirection: "row", alignItems: "center", gap: tight ? space[1] : space[1.5], height: SCREEN_BAR_HEIGHT, paddingHorizontal: space[4], zIndex: 30 }}
    >
      <BoardInbox theme={theme} compact={false} tight={tight} onInbox={onInbox} />
      <Picker
        theme={theme}
        tree={tree.data}
        selection={selection}
        onSelect={select}
        pinnedIds={pinnedIds}
        onTogglePin={(projectId) => togglePin.mutate(projectId)}
        openRequest={pickerRequest}
        fit
      />
      {selection.kind === "project" && (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={pinnedIds.has(selection.id) ? "Unfavorite this project" : "Favorite this project"}
          onPress={() => togglePin.mutate(selection.id)}
          hitSlop={4}
          style={({ pressed }) => ({ width: heights.button, height: heights.button, alignItems: "center", justifyContent: "center", borderRadius: radii.md, backgroundColor: pressed ? colors.pressed : "transparent" })}
        >
          <StarIcon filled={pinnedIds.has(selection.id)} size={iconSize.sm} color={pinnedIds.has(selection.id) ? colors.star : colors.textMuted} />
        </Pressable>
      )}
      <ViewSwitcher theme={theme} view={view} onChange={setView} />
      {filterButton}
      {favorites && !tight ? <View style={{ flexShrink: 1, minWidth: 0, marginLeft: space[1] }}>{favorites}</View> : null}
      <View style={{ flex: 1 }} />
      {hostTag}
      {workingChip}
      {newButton}
      <View style={{ flexDirection: "row", alignItems: "center", gap: space[1.5] }}>
        {tight ? null : <Text style={{ ...font.label, color: colors.textMuted }}>Done</Text>}
        <Switch accessibilityLabel="Show done issues" value={showDone} onValueChange={setShowDone} />
      </View>
      <HeaderChatButton theme={theme} />
    </View>
  );

  const content = (
    <>
      <View style={{ gap: space[2], ...(layout.compact ? null : { flex: 1, minHeight: 0 }) }}>
      {layout.compact ? (
        // On phones the pickers and status tabs scroll under the fixed actions.
        <View style={{ zIndex: 20 }}>
          <Picker
            theme={theme}
            tree={tree.data}
            selection={selection}
            onSelect={select}
            pinnedIds={pinnedIds}
            onTogglePin={(projectId) => togglePin.mutate(projectId)}
            favorites={favorites}
            openRequest={pickerRequest}
            accessory={
              <>
                <ViewSwitcher theme={theme} view={view} onChange={setView} />
                {filterButton}
              </>
            }
          />
        </View>
      ) : null}

      <HostDownBanner
        theme={theme}
        hostIds={[source.hostId]}
        onRetry={() => {
          void tree.refetch();
          void active.refetch();
        }}
      />
      {error && hosts.isStale(source.hostId) ? null : error ? (
        <ListError
          theme={theme}
          host={hosts.label(source.hostId)}
          message={isOfflineError(error.message) ? error.message : `Refresh failed: ${error.message}${active.dataUpdatedAt ? `. Showing data from ${formatTime(active.dataUpdatedAt)}.` : ""}`}
          onRetry={() => {
            void tree.refetch();
            void active.refetch();
          }}
        />
      ) : (
        liveUpdates.error && (
          <Text style={{ color: colors.warningText, ...font.caption }}>Live updates paused: {liveUpdates.error}</Text>
        )
      )}

      {emptyBoard ? (
        local && noProjects ? (
          <ListEmpty theme={theme} title="No projects yet" hint="A ticket here is a Paseo workspace, so it needs a project: add one with Add project in Paseo's sidebar, then come back to create tickets in it." />
        ) : (
          <ListEmpty
            theme={theme}
            title="No tickets yet"
            hint={local ? "A new ticket gets its own workspace in a project; assign it an agent to start work." : "Create one here, or ask an agent to write it."}
            action={{ label: "New ticket", onPress: () => setCreating({ category: null }) }}
          />
        )
      ) : boardData && me && boardIssues ? (
          <StaleRow fill stale={hosts.isStale(source.hostId)}>
          <PagedBoard
            pager={pager}
            active={shown}
            theme={theme}
            compact={layout.compact}
            issues={boardIssues}
            showDone={showDone}
            onShowMore={showMore}
            moreRef={moreRef}
            scrollX={scrollX.current}
            onScrollX={(x) => (scrollX.current = x)}
            columnYs={columnYs}
            restoreSeq={restoreSeq}
            onColumnScroll={onColumnScroll}
            refresh={columnRefresh}
            onOpenIssue={onOpenIssue}
            onMoveToColumn={(issue, category) => void moveToColumn(issue, category)}
            onCreateInColumn={(category) => setCreating({ category })}
            switcherAccessory={workingChip}
          />
          </StaleRow>
        ) : (
          !error && <ListSkeleton theme={theme} />
        )}
      </View>
      <CreateTicketDialog
        theme={theme}
        compact={layout.compact}
        open={creating !== null}
        slot={creatingOpen?.slot ?? ""}
        restored={creatingOpen?.restored ?? false}
        statusCategory={creating?.category ?? null}
        project={selection.kind === "project" && tree.data ? { id: selection.id, label: selectionLabel(tree.data, selection) } : null}
        onClose={() => setCreating(null)}
        onCreated={(issueId) => showTicket({ issueId, scope: "all" })}
      />
    </>
  );

  return (
    <KeyboardAwareView style={{ flex: 1, backgroundColor: colors.page }}>
    {layout.compact ? (
      <View style={{ flexDirection: "row", alignItems: "center", paddingHorizontal: space[3], gap: space[2] }}>
        <BoardInbox theme={theme} compact onInbox={onInbox} />
        <View style={{ flex: 1 }} />
        {hostTag}
        {newButton}
      </View>
    ) : wideHeader}
    {layout.compact ? (
    <KeyboardAwareScrollView
      ref={scrollRef}
      style={{ flex: 1 }}
      scrollEventThrottle={64}
      onLayout={(event) => (viewportHeight.current = event.nativeEvent.layout.height)}
      onScroll={(event) => {
        // Hidden: whatever the browser does to a scroll without a layout box is not the user's.
        if (!shown) return;
        const { contentOffset, layoutMeasurement, contentSize } = event.nativeEvent;
        scrollY.current = contentOffset.y;
        pager.lastScroll = Date.now();
        // Within a screen of the end: the next page of every column, once per length of the board.
        if (contentOffset.y + layoutMeasurement.height * 2 >= contentSize.height && askedAt.current !== contentSize.height) {
          askedAt.current = contentSize.height;
          moreRef.current?.();
        }
      }}
      onContentSizeChange={(_width, height) => {
        // Back from a ticket: where it was, once the cards reach that far again.
        if (restoreY.current > 0 && height >= restoreY.current + viewportHeight.current) {
          scrollRef.current?.scrollTo({ y: restoreY.current, animated: false });
          restoreY.current = 0;
        }
      }}
      contentContainerStyle={{ paddingHorizontal: layout.compact ? space[3] : space[4], paddingBottom: Math.max(layout.compact ? space[3] : space[4], fabInset), gap: space[2] }}
      refreshControl={<RefreshControl refreshing={pull.refreshing} onRefresh={pull.onRefresh} tintColor={colors.textMuted} />}
    >
      {content}
    </KeyboardAwareScrollView>
    ) : (
      // Wide (issue #154): nothing scrolls the board as a whole; each column scrolls under its header.
      <View style={{ flex: 1, minHeight: 0, paddingHorizontal: space[4], paddingBottom: space[3], gap: space[2] }}>{content}</View>
    )}
    </KeyboardAwareView>
  );
}

// The columns, drawing as many cards as the pager says, and the idle fill: BOARD_TRICKLE more per
// column while the board sits still, up to BOARD_PREFILL (or every card), one step per idle moment.
// Only this re-renders as the columns fill (issue #135).
function PagedBoard({ pager, ...props }: Omit<BoardViewProps, "limit"> & { pager: Pager }) {
  const limit = usePagerLimit(pager);
  const cardCount = props.issues.length;
  const active = props.active ?? true;
  useEffect(() => {
    if (!active || limit >= BOARD_PREFILL || limit >= cardCount) return;
    const idle: (callback: () => void) => unknown = idleApi ? (callback) => idleApi.request(callback, { timeout: 1000 }) : (callback) => setTimeout(callback, 50);
    const cancel = (handle: unknown) => (idleApi ? idleApi.cancel(handle as number) : clearTimeout(handle as ReturnType<typeof setTimeout>));
    let handle: unknown;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const attempt = () => {
      const since = Date.now() - pager.lastScroll;
      if (since < PREFILL_QUIET_MS) {
        timer = setTimeout(() => (handle = idle(attempt)), PREFILL_QUIET_MS - since);
        return;
      }
      if (pager.pump !== null) return;
      const next = Math.min(BOARD_PREFILL, Math.max(pager.get(), pager.wanted) + BOARD_TRICKLE);
      pager.wanted = next;
      pager.set(next);
    };
    handle = idle(attempt);
    return () => {
      cancel(handle);
      if (timer) clearTimeout(timer);
    };
  }, [limit, cardCount, active]);
  return <BoardView {...props} limit={limit} />;
}
