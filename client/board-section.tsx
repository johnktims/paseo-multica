import type { PluginTheme } from "@getpaseo/plugin";
import type { PluginScreenProps } from "@getpaseo/plugin/client";
import { useKey, useRpc, useSource } from "./source";
import { Icon, Loading, ScrollView as HostScrollView, useToast } from "@getpaseo/plugin/client/ui";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useRef, useState } from "react";
import { Pressable, RefreshControl, Switch, Text, View, type LayoutChangeEvent, type ScrollView } from "react-native";
import { ListError } from "./list-state";
import { type BoardViewName, type IssueCard, setStatusRpc as setIssueStatusRpc, statusesRpc, issuesRpc, pinsRpc, setPinRpc, treeRpc } from "../shared/contracts";
import { AssigneeFilterButton, useAssigneeFilter, useMe } from "./assignee-chips";
import { ViewSwitcher, WorkingChip } from "./board-controls";
import { agentEmojiFor, applyView, busiestAgent, workingCount } from "./views";
import { BoardView } from "./board-view";
import { CreateTicketDialog } from "./create-ticket";
import { formatTime } from "./format";
import { KeyboardAwareScrollView, KeyboardAwareView } from "./keyboard";
import { useLiveUpdates } from "./live";
import { OmniSearch } from "./omni-search";
import { StarIcon } from "./star";
import { statusForColumn } from "./statuses";
import { COLUMN_LABELS } from "./board";
import { HostTag } from "./host-tag";
import { useShownHosts } from "./hosts";
import { parseSelection, Picker, projectIdsFor, selectionKey, selectionLabel, type Selection } from "./picker";
import { useUpdateViewPrefs, useViewPrefs } from "./view-prefs";

// Polling only when the host can't stream live updates (see client/live.ts).
const REFRESH_INTERVAL_MS = 30_000;
const SEARCH_BAR_ROOM = 64;

// A ticket to show: its id and the board selection (scope) it was opened from.
export interface DialogTarget {
  scope: string;
  issueId: string;
  // The ticket key, for a phone screen title.
  identifier?: string;
}

interface BoardSectionProps {
  theme: PluginTheme;
  layout: PluginScreenProps["layout"];
  // Shows a ticket of this board: its own screen on a phone, a full page on wide layouts.
  onShowTicket(target: DialogTarget): void;
  // Bumped by the Search and Projects shortcuts.
  searchRequest?: number;
  pickerRequest?: number;
  // Called once the board has acted on them, so a later visit doesn't act again.
  onRequestsDone?(): void;
}

// The board of one host: the project picker, view and filter controls, and the columns. Navigation
// (inbox, agents, other hosts) is the rail's, so the header carries none of it.
export function BoardSection({ theme, layout, onShowTicket, searchRequest, pickerRequest, onRequestsDone }: BoardSectionProps) {
  const qk = useKey();
  const { colors } = theme;
  const prefs = useViewPrefs();
  const updateViewPrefs = useUpdateViewPrefs();
  const hosts = useShownHosts();
  const source = useSource();
  const selection = parseSelection(prefs.prefs.selection);
  const [showDone, setShowDone] = useState(false);

  const liveUpdates = useLiveUpdates();
  const poll = liveUpdates.live ? false : REFRESH_INTERVAL_MS;
  const getTree = useRpc(treeRpc);
  const getIssues = useRpc(issuesRpc);
  const listStatuses = useRpc(statusesRpc);
  const setIssueStatus = useRpc(setIssueStatusRpc);
  const getPins = useRpc(pinsRpc);
  const setPin = useRpc(setPinRpc);
  const queryClient = useQueryClient();
  const toast = useToast();
  const scrollRef = useRef<ScrollView>(null);
  const searchHidden = useRef(false);
  const searchBarHeight = useRef(0);
  const contentHeight = useRef(0);
  const [searchQuery, setSearchQuery] = useState("");
  const [viewportHeight, setViewportHeight] = useState(0);
  // null: closed. category: the board column whose + opened it (null for the header +).
  const [creating, setCreating] = useState<{ category: string | null } | null>(null);
  const showTicket = onShowTicket;

  const pins = useQuery({ queryKey: qk("pins"), queryFn: () => getPins({}), refetchInterval: poll });
  const pinnedIds = new Set(pins.data?.projectIds ?? []);
  const togglePin = useMutation({
    mutationFn: (projectId: string) => setPin({ projectId, pinned: !pinnedIds.has(projectId) }),
    onSuccess: (data) => queryClient.setQueryData(qk("pins"), data),
    onError: (failure: Error) => toast.error(`Couldn't update favorites: ${failure.message}`),
  });

  const tree = useQuery({ queryKey: qk("tree"), queryFn: () => getTree({}), refetchInterval: poll });
  const projectIds = tree.data ? projectIdsFor(tree.data, selection) : undefined;
  const issues = useQuery({
    queryKey: qk("issues", selectionKey(selection)),
    queryFn: () => getIssues({ projectIds: projectIds ?? null }),
    enabled: projectIds !== undefined && prefs.ready,
    refetchInterval: poll,
  });

  const me = useMe();
  const visibleIssues = useAssigneeFilter(issues.data, me);
  const view = prefs.prefs.boardView;
  const setView = (next: BoardViewName) => updateViewPrefs({ boardView: next });
  const boardIssues = visibleIssues && me ? applyView(visibleIssues, view, me) : undefined;
  const working = visibleIssues ? workingCount(visibleIssues) : 0;
  const workingAgent = visibleIssues ? busiestAgent(visibleIssues) : undefined;
  const active = issues;
  const error = tree.error ?? active.error;
  const refreshing = active.isRefetching || tree.isRefetching;

  // The search bar sits above the top: scroll back to it for the Search shortcut.
  useEffect(() => {
    if (!searchRequest && !pickerRequest) return;
    if (searchRequest) {
      searchHidden.current = true;
      scrollRef.current?.scrollTo({ y: 0, animated: true });
    }
    onRequestsDone?.();
  }, [searchRequest, pickerRequest]);

  function hideSearchOnce() {
    const offset = (layout.compact ? 12 : 24) + searchBarHeight.current;
    if (searchHidden.current || !scrollRef.current || searchBarHeight.current === 0 || viewportHeight === 0) return;
    if (contentHeight.current < viewportHeight + offset) return;
    scrollRef.current.scrollTo({ y: offset, animated: false });
    searchHidden.current = true;
  }

  function openSearchResult(issueId: string, identifier?: string) {
    showTicket({ issueId, scope: "all", ...(identifier ? { identifier } : {}) });
  }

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
    const identifier = issues.data?.find((issue) => issue.id === issueId)?.identifier;
    showTicket({ issueId, scope: selectionKey(selection), ...(identifier ? { identifier } : {}) });
  }

  function select(next: Selection) {
    updateViewPrefs({ selection: selectionKey(next), lastTicket: null });
  }

  function refresh() {
    void tree.refetch();
    void active.refetch();
  }

  const newButton = (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel="New ticket"
      onPress={() => setCreating({ category: null })}
      hitSlop={4}
      style={{ height: 32, width: 32, alignItems: "center", justifyContent: "center", borderRadius: 6 }}
    >
      <Icon name="Plus" size={18} color={colors.foregroundMuted} />
    </Pressable>
  );
  const workingChip = (
    <WorkingChip
      theme={theme}
      count={working}
      agentName={workingAgent && (agentEmojiFor(visibleIssues ?? [], workingAgent) ?? workingAgent)}
      selected={view === "working"}
      onPress={() => setView(view === "working" ? "all" : "working")}
    />
  );
  const favorites =
    pinnedIds.size > 0 && tree.data ? (
      <HostScrollView horizontal keyboardShouldPersistTaps="handled" showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 6, paddingHorizontal: layout.compact ? 8 : 0, paddingVertical: layout.compact ? 4 : 0 }}>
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
                gap: 4,
                paddingHorizontal: 10,
                paddingVertical: 5,
                borderRadius: 999,
                borderWidth: 1,
                borderColor: selected ? colors.accent : colors.border,
                backgroundColor: selected ? colors.surface2 : colors.surface1,
              }}
            >
              <StarIcon filled size={12} color={colors.statusWarning} />
              <Text numberOfLines={1} style={{ color: colors.foreground, maxWidth: 220, fontSize: 13 }}>
                {name}
              </Text>
            </Pressable>
          );
        })}
      </HostScrollView>
    ) : null;

  const hostTag = hosts.multi ? <HostTag theme={theme} label={hosts.label(source.hostId)} hostId={source.hostId} /> : null;

  return (
    <KeyboardAwareView style={{ flex: 1, backgroundColor: colors.surface0 }}>
    <KeyboardAwareScrollView
      ref={scrollRef}
      style={{ flex: 1 }}
      contentContainerStyle={{ padding: layout.compact ? 12 : 24, gap: 12, minHeight: viewportHeight + SEARCH_BAR_ROOM }}
      onLayout={(event) => setViewportHeight(event.nativeEvent.layout.height)}
      onContentSizeChange={(_width, height) => {
        contentHeight.current = height;
        hideSearchOnce();
      }}
      refreshControl={<RefreshControl refreshing={refreshing} onRefresh={refresh} tintColor={colors.foregroundMuted} />}
    >
      <OmniSearch theme={theme} query={searchQuery} onQuery={setSearchQuery} onOpen={openSearchResult} focusRequest={searchRequest} onBarLayout={(event: LayoutChangeEvent) => {
          searchBarHeight.current = event.nativeEvent.layout.height;
          hideSearchOnce();
        }} />
      {!searchQuery && (
      <View style={{ gap: layout.compact ? 10 : 12 }}>
      {layout.compact ? (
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
                {hostTag}
                {newButton}
              </>
            }
          />
        </View>
      ) : (
        <>
          <View style={{ flexDirection: "row", gap: 12, alignItems: "flex-start" }}>
            <View style={{ flexDirection: "row", alignItems: "center", flex: 1, maxWidth: 470 }}>
              <View style={{ flex: 1 }}>
                <Picker
                  theme={theme}
                  tree={tree.data}
                  selection={selection}
                  onSelect={select}
                  pinnedIds={pinnedIds}
                  onTogglePin={(projectId) => togglePin.mutate(projectId)}
                  openRequest={pickerRequest}
                />
              </View>
              {selection.kind === "project" && (
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={pinnedIds.has(selection.id) ? "Unfavorite this project" : "Favorite this project"}
                  onPress={() => togglePin.mutate(selection.id)}
                  style={{ padding: 10 }}
                >
                  <StarIcon filled={pinnedIds.has(selection.id)} size={18} color={pinnedIds.has(selection.id) ? colors.statusWarning : colors.foregroundMuted} />
                </Pressable>
              )}
            </View>
            <View style={{ flex: 1 }} />
            <View style={{ flexDirection: "row", alignItems: "center", gap: 4, height: 36 }}>
              {hostTag}
              {newButton}
              <View style={{ flexDirection: "row", alignItems: "center", gap: 6, marginLeft: 8 }}>
                <Text style={{ color: colors.foregroundMuted }}>Done</Text>
                <Switch accessibilityLabel="Show done issues" value={showDone} onValueChange={setShowDone} />
              </View>
            </View>
          </View>
          {favorites}
        </>
      )}

      {error ? (
        <ListError
          theme={theme}
          message={`Refresh failed: ${error.message}${active.dataUpdatedAt ? `. Showing data from ${formatTime(active.dataUpdatedAt)}.` : ""}`}
          onRetry={() => {
            void tree.refetch();
            void active.refetch();
          }}
        />
      ) : (
        liveUpdates.error && (
          <Text style={{ color: colors.statusWarning, fontSize: 12 }}>Live updates paused: {liveUpdates.error}</Text>
        )
      )}

      {!layout.compact && issues.data && me && (
        <View style={{ flexDirection: "row", alignItems: "center", gap: 8, zIndex: 20 }}>
          <ViewSwitcher theme={theme} view={view} onChange={setView} />
          <AssigneeFilterButton theme={theme} issues={issues.data} me={me} />
          {active.dataUpdatedAt > 0 && !error && (
            <Text style={{ color: colors.foregroundMuted, fontSize: 12, marginLeft: 4 }}>Updated {formatTime(active.dataUpdatedAt)}</Text>
          )}
          <View style={{ flex: 1 }} />
          {workingChip}
        </View>
      )}

      {issues.data && me && boardIssues ? (
          <BoardView
            theme={theme}
            compact={layout.compact}
            issues={boardIssues}
            showDone={showDone}
            onOpenIssue={openIssue}
            onMoveToColumn={(issue, category) => void moveToColumn(issue, category)}
            onCreateInColumn={(category) => setCreating({ category })}
            switcherAccessory={
              <>
                <AssigneeFilterButton theme={theme} issues={issues.data} me={me} />
                {workingChip}
              </>
            }
          />
        ) : (
          !error && <Loading />
        )}
      </View>
      )}
      <CreateTicketDialog
        theme={theme}
        compact={layout.compact}
        open={creating !== null}
        statusCategory={creating?.category ?? null}
        project={selection.kind === "project" && tree.data ? { id: selection.id, label: selectionLabel(tree.data, selection) } : null}
        onClose={() => setCreating(null)}
        onCreated={(issueId) => showTicket({ issueId, scope: "all" })}
      />
    </KeyboardAwareScrollView>
    </KeyboardAwareView>
  );
}
