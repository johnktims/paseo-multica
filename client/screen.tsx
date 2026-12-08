import type { PluginOpenScreenInput, PluginScreenProps } from "@getpaseo/plugin/client";
import { useRpc } from "@getpaseo/plugin/client";
import { Icon, Loading, ScrollView as HostScrollView, useToast } from "@getpaseo/plugin/client/ui";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useRef, useState } from "react";
import { Pressable, RefreshControl, Switch, Text, View, type LayoutChangeEvent, type ScrollView } from "react-native";
import { type BoardViewName, type IssueCard, setStatusRpc as setIssueStatusRpc, statusesRpc, inboxCountRpc, agentsRpc, issuesRpc, pinsRpc, setPinRpc, treeRpc } from "../shared/contracts";
import { AgentsView } from "./agents-view";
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
import { InboxView } from "./inbox-view";
import { PrListView, usePrNeedsReview } from "./pr-list";
import { TicketScreen } from "./ticket-screen";
import { parseSelection, Picker, projectIdsFor, selectionKey, selectionLabel, type Selection } from "./picker";
import { updateViewPrefs, useViewPrefs } from "./view-prefs";

// Polling only when the host can't stream live updates (see client/live.ts).
const REFRESH_INTERVAL_MS = 30_000;
const SEARCH_BAR_ROOM = 64;

// A ticket to show: its id and the board selection (scope) it was opened from.
interface DialogTarget {
  scope: string;
  issueId: string;
  // The ticket key, for a phone screen title.
  identifier?: string;
}

type Tab = "board" | "agents" | "inbox" | "prs";

// Kept while the app runs, so coming back from a pushed ticket lands on the same tab.
let rememberedTab: Tab = "board";

export function MulticaScreen({ theme, layout, params, openScreen }: PluginScreenProps & { openScreen(input: PluginOpenScreenInput): void }) {
  const { colors } = theme;
  const prefs = useViewPrefs();
  const selection = parseSelection(prefs.prefs.selection);
  const [tab, setTabState] = useState<Tab>(params.view === "inbox" || params.view === "prs" ? params.view : rememberedTab === "inbox" || rememberedTab === "prs" ? rememberedTab : "board");
  const setTab = (next: Tab) => {
    rememberedTab = next;
    setTabState(next);
  };
  const [showDone, setShowDone] = useState(false);

  const liveUpdates = useLiveUpdates();
  const poll = liveUpdates.live ? false : REFRESH_INTERVAL_MS;
  const getTree = useRpc(treeRpc);
  const getIssues = useRpc(issuesRpc);
  const getAgents = useRpc(agentsRpc);
  const getInboxCount = useRpc(inboxCountRpc);
  const listStatuses = useRpc(statusesRpc);
  const setIssueStatus = useRpc(setIssueStatusRpc);
  const inboxCount = useQuery({ queryKey: ["multica", "inbox-count"], queryFn: () => getInboxCount({}), refetchInterval: liveUpdates.live ? false : 60_000 });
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
  // Wide layouts show a ticket as a full page in place of the board, with a back button.
  const [page, setPage] = useState<DialogTarget | null>(null);

  function showTicket(target: DialogTarget) {
    updateViewPrefs({ lastTicket: { issueId: target.issueId, scope: target.scope } });
    if (layout.compact) openScreen({ screenId: "issue", params: { ...target } });
    else setPage(target);
  }

  const pins = useQuery({ queryKey: ["multica", "pins"], queryFn: () => getPins({}), refetchInterval: poll });
  const pinnedIds = new Set(pins.data?.projectIds ?? []);
  const togglePin = useMutation({
    mutationFn: (projectId: string) => setPin({ projectId, pinned: !pinnedIds.has(projectId) }),
    onSuccess: (data) => queryClient.setQueryData(["multica", "pins"], data),
    onError: (failure: Error) => toast.error(`Favorite failed: ${failure.message}`),
  });

  const tree = useQuery({ queryKey: ["multica", "tree"], queryFn: () => getTree({}), refetchInterval: poll });
  const projectIds = tree.data ? projectIdsFor(tree.data, selection) : undefined;
  const issues = useQuery({
    queryKey: ["multica", "issues", selectionKey(selection)],
    queryFn: () => getIssues({ projectIds: projectIds ?? null }),
    enabled: projectIds !== undefined && tab === "board" && prefs.ready,
    refetchInterval: poll,
  });
  const agents = useQuery({
    queryKey: ["multica", "agents"],
    queryFn: () => getAgents({}),
    enabled: tab === "agents",
    refetchInterval: poll,
  });

  const me = useMe();
  const visibleIssues = useAssigneeFilter(issues.data, me);
  const view = prefs.prefs.boardView;
  const setView = (next: BoardViewName) => updateViewPrefs({ boardView: next });
  const boardIssues = visibleIssues && me ? applyView(visibleIssues, view, me) : undefined;
  const working = visibleIssues ? workingCount(visibleIssues) : 0;
  const workingAgent = visibleIssues ? busiestAgent(visibleIssues) : undefined;
  const active = tab === "board" ? issues : agents;
  const error = tree.error ?? active.error;
  const refreshing = active.isRefetching || tree.isRefetching;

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
      queryKey: ["multica", "statuses", issue.projectId],
      queryFn: () => listStatuses({ projectId: issue.projectId }),
      staleTime: 5 * 60_000,
    });
    const key = statusForColumn(statuses, category);
    if (!key) {
      toast.error(`This project's workflow has no ${COLUMN_LABELS[category] ?? category} status.`);
      return;
    }
    const name = statuses.find((status) => status.key === key)?.name ?? key;
    const issuesKey = ["multica", "issues", selectionKey(selection)];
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
    setTab("board");
  }

  function refresh() {
    void tree.refetch();
    void active.refetch();
  }

  function TabButton({ value, label }: { value: Tab; label: string }) {
    const selected = tab === value;
    return (
      <Pressable
        accessibilityRole="tab"
        accessibilityState={{ selected }}
        onPress={() => {
          setTab(value);
              }}
        style={{ paddingHorizontal: 12, paddingVertical: 6, borderRadius: 6, backgroundColor: selected ? colors.surface2 : "transparent" }}
      >
        <Text style={{ color: selected ? colors.foreground : colors.foregroundMuted }}>{label}</Text>
      </Pressable>
    );
  }

  const needsReview = usePrNeedsReview();
  const unread = inboxCount.data?.unread ?? 0;
  const inboxButton = (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`Open inbox, ${unread} unread`}
      onPress={() => setTab("inbox")}
      hitSlop={4}
      style={{ flexDirection: "row", alignItems: "center", gap: 6, height: 32, paddingHorizontal: layout.compact ? 6 : 12, borderRadius: 6 }}
    >
      {layout.compact ? <Icon name="Inbox" size={18} color={colors.foregroundMuted} /> : <Text style={{ color: colors.foregroundMuted }}>Inbox</Text>}
      {unread > 0 && (
        <View
          style={{
            minWidth: layout.compact ? 16 : 20,
            paddingHorizontal: layout.compact ? 4 : 6,
            borderRadius: 999,
            backgroundColor: colors.accent,
            alignItems: "center",
            ...(layout.compact ? { position: "absolute" as const, top: 0, right: 0 } : null),
          }}
        >
          <Text style={{ color: colors.accentForeground, fontSize: layout.compact ? 10 : 12, fontWeight: "700" }}>{unread}</Text>
        </View>
      )}
    </Pressable>
  );
  const prsButton = (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`Open pull requests, ${needsReview} need your review`}
      onPress={() => setTab("prs")}
      hitSlop={4}
      style={{ flexDirection: "row", alignItems: "center", gap: 6, height: 32, paddingHorizontal: layout.compact ? 6 : 12, borderRadius: 6 }}
    >
      {layout.compact ? <Icon name="GitPullRequest" size={18} color={colors.foregroundMuted} /> : <Text style={{ color: colors.foregroundMuted }}>Pull requests</Text>}
      {needsReview > 0 && (
        <View
          style={{
            minWidth: layout.compact ? 16 : 20,
            paddingHorizontal: layout.compact ? 4 : 6,
            borderRadius: 999,
            backgroundColor: colors.statusWarning,
            alignItems: "center",
            ...(layout.compact ? { position: "absolute" as const, top: 0, right: 0 } : null),
          }}
        >
          <Text style={{ color: colors.accentForeground, fontSize: layout.compact ? 10 : 12, fontWeight: "700" }}>{needsReview}</Text>
        </View>
      )}
    </Pressable>
  );
  const agentsButton = (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={tab === "agents" ? "Show board" : "Show agents"}
      accessibilityState={{ selected: tab === "agents" }}
      onPress={() => setTab(tab === "agents" ? "board" : "agents")}
      hitSlop={4}
      style={{ height: 32, width: 32, alignItems: "center", justifyContent: "center", borderRadius: 6, backgroundColor: tab === "agents" ? colors.surface2 : "transparent" }}
    >
      <Icon name="Bot" size={18} color={tab === "agents" ? colors.foreground : colors.foregroundMuted} />
    </Pressable>
  );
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
          return (
            <Pressable
              key={projectId}
              accessibilityRole="button"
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
                {selectionLabel(tree.data, { kind: "project", id: projectId })}
              </Text>
            </Pressable>
          );
        })}
      </HostScrollView>
    ) : null;

  if (tab === "prs") {
    return (
      <View style={{ flex: 1, backgroundColor: colors.surface0 }}>
        <View style={{ flexDirection: "row", alignItems: "center", gap: 8, paddingHorizontal: layout.compact ? 8 : 20, paddingVertical: 8 }}>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Show board"
            onPress={() => setTab("board")}
            hitSlop={4}
            style={{ flexDirection: "row", alignItems: "center", gap: 2, height: 32, paddingRight: 10, paddingLeft: 4, borderRadius: 6 }}
          >
            <Icon name="ChevronLeft" size={18} color={colors.foregroundMuted} />
            <Text style={{ color: colors.foregroundMuted }}>Board</Text>
          </Pressable>
          <Text style={{ color: colors.foreground, fontWeight: "600", fontSize: 16 }}>Pull requests</Text>
        </View>
        <PrListView
          theme={theme}
          compact={layout.compact}
          onOpenPr={(row) => openScreen({ screenId: "pr", params: { repo: row.repo, number: String(row.number), issueId: row.issueId } })}
          onOpenTicket={(row) => {
            setTab("board");
            showTicket({ issueId: row.issueId, scope: "all", identifier: row.identifier });
          }}
        />
      </View>
    );
  }

  if (tab === "inbox") {
    return (
      <View style={{ flex: 1, backgroundColor: colors.surface0 }}>
        <View style={{ flexDirection: "row", alignItems: "center", gap: 8, paddingHorizontal: layout.compact ? 8 : 20, paddingVertical: 8 }}>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Show board"
            onPress={() => setTab("board")}
            hitSlop={4}
            style={{ flexDirection: "row", alignItems: "center", gap: 2, height: 32, paddingRight: 10, paddingLeft: 4, borderRadius: 6 }}
          >
            <Icon name="ChevronLeft" size={18} color={colors.foregroundMuted} />
            <Text style={{ color: colors.foregroundMuted }}>Board</Text>
          </Pressable>
          <Text style={{ color: colors.foreground, fontWeight: "600", fontSize: 16 }}>Inbox</Text>
          <View style={{ flex: 1 }} />
          {newButton}
        </View>
        <InboxView theme={theme} compact={layout.compact} openScreen={openScreen} />
        <CreateTicketDialog
          theme={theme}
          compact={layout.compact}
          open={creating !== null}
          project={null}
          onClose={() => setCreating(null)}
          onCreated={(issueId) => showTicket({ issueId, scope: "all" })}
        />
      </View>
    );
  }

  if (page && !layout.compact) {
    return (
      <TicketScreen
        key={page.issueId}
        theme={theme}
        compact={false}
        scope={page.scope}
        issueId={page.issueId}
        issues={issues.data}
        onBack={() => {
          searchHidden.current = false;
          setPage(null);
        }}
        openScreen={openScreen}
      />
    );
  }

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
      <OmniSearch theme={theme} query={searchQuery} onQuery={setSearchQuery} onOpen={openSearchResult} onBarLayout={(event: LayoutChangeEvent) => {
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
            accessory={
              <>
                {tab === "board" && <ViewSwitcher theme={theme} view={view} onChange={setView} />}
                {inboxButton}
                {prsButton}
                {agentsButton}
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
              <TabButton value="board" label="Board" />
              <TabButton value="agents" label="Agents" />
              {inboxButton}
              {prsButton}
              {newButton}
              {tab === "board" && (
                <View style={{ flexDirection: "row", alignItems: "center", gap: 6, marginLeft: 8 }}>
                  <Text style={{ color: colors.foregroundMuted }}>Done</Text>
                  <Switch accessibilityLabel="Show done issues" value={showDone} onValueChange={setShowDone} />
                </View>
              )}
            </View>
          </View>
          {favorites}
        </>
      )}

      {error ? (
        <Text style={{ color: colors.statusDanger }}>
          Refresh failed: {error.message}
          {active.dataUpdatedAt ? `. Showing data from ${formatTime(active.dataUpdatedAt)}.` : ""}
        </Text>
      ) : (
        liveUpdates.error && (
          <Text style={{ color: colors.statusWarning, fontSize: 12 }}>Live updates paused: {liveUpdates.error}</Text>
        )
      )}

      {tab === "board" && !layout.compact && issues.data && me && (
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

      {tab === "board" ? (
        issues.data && me && boardIssues ? (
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
        )
      ) : agents.data ? (
        <AgentsView theme={theme} agents={agents.data} onOpenIssue={openIssue} />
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
