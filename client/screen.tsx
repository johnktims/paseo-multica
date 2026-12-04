import type { PluginOpenScreenInput, PluginScreenProps } from "@getpaseo/plugin/client";
import { useRpc } from "@getpaseo/plugin/client";
import { Loading, useToast } from "@getpaseo/plugin/client/ui";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useRef, useState } from "react";
import { Pressable, RefreshControl, ScrollView, Switch, Text, View } from "react-native";
import { addCommentRpc, agentsRpc, issuesRpc, pinsRpc, setPinRpc, treeRpc } from "../shared/contracts";
import type { QueuedReply } from "./issue-chat";
import { QueueView } from "./queue-view";
import { scrollToView } from "./scroll";
import { AgentsView } from "./agents-view";
import { BoardView } from "./board-view";
import { formatTime } from "./format";
import { StarIcon } from "./star";
import { Picker, projectIdsFor, selectionKey, selectionLabel, type Selection } from "./picker";

const REFRESH_INTERVAL_MS = 30_000;

type Tab = "board" | "queue" | "agents";

export function MulticaScreen({ theme, layout, openScreen }: PluginScreenProps & { openScreen(input: PluginOpenScreenInput): void }) {
  const { colors } = theme;
  const [selection, setSelection] = useState<Selection>({ kind: "all" });
  const [tab, setTab] = useState<Tab>("board");
  const [showDone, setShowDone] = useState(false);

  const getTree = useRpc(treeRpc);
  const getIssues = useRpc(issuesRpc);
  const getAgents = useRpc(agentsRpc);
  const getPins = useRpc(pinsRpc);
  const setPin = useRpc(setPinRpc);
  const queryClient = useQueryClient();
  const toast = useToast();
  const postComment = useRpc(addCommentRpc);
  const scrollRef = useRef<ScrollView>(null);
  const contentRef = useRef<View>(null);
  const [pendingSends, setPendingSends] = useState(0);
  const [failedReplies, setFailedReplies] = useState<Map<string, QueuedReply & { error: string }>>(new Map());

  function updateFailedReplies(change: (next: Map<string, QueuedReply & { error: string }>) => void) {
    setFailedReplies((previous) => {
      const next = new Map(previous);
      change(next);
      return next;
    });
  }

  function sendInBackground(reply: QueuedReply) {
    setPendingSends((count) => count + 1);
    updateFailedReplies((next) => next.delete(reply.issueId));
    postComment({ issueId: reply.issueId, content: reply.content, parentId: reply.parentId })
      .then(() => queryClient.invalidateQueries({ queryKey: ["multica", "comments", reply.issueId] }))
      .catch((failure: Error) => {
        updateFailedReplies((next) => next.set(reply.issueId, { ...reply, error: failure.message }));
        toast.error(`A reply didn't send: ${failure.message}`);
      })
      .finally(() => setPendingSends((count) => count - 1));
  }

  const pins = useQuery({ queryKey: ["multica", "pins"], queryFn: () => getPins({}), refetchInterval: REFRESH_INTERVAL_MS });
  const pinnedIds = new Set(pins.data?.projectIds ?? []);
  const togglePin = useMutation({
    mutationFn: (projectId: string) => setPin({ projectId, pinned: !pinnedIds.has(projectId) }),
    onSuccess: (data) => queryClient.setQueryData(["multica", "pins"], data),
    onError: (failure: Error) => toast.error(`Favorite failed: ${failure.message}`),
  });

  const tree = useQuery({ queryKey: ["multica", "tree"], queryFn: () => getTree({}), refetchInterval: REFRESH_INTERVAL_MS });
  const projectIds = tree.data ? projectIdsFor(tree.data, selection) : undefined;
  const issues = useQuery({
    queryKey: ["multica", "issues", selectionKey(selection)],
    queryFn: () => getIssues({ projectIds: projectIds ?? null }),
    enabled: projectIds !== undefined && tab !== "agents",
    refetchInterval: REFRESH_INTERVAL_MS,
  });
  const agents = useQuery({
    queryKey: ["multica", "agents"],
    queryFn: () => getAgents({}),
    enabled: tab === "agents",
    refetchInterval: REFRESH_INTERVAL_MS,
  });

  const active = tab === "agents" ? agents : issues;
  const error = tree.error ?? active.error;
  const refreshing = active.isRefetching || tree.isRefetching;

  function openIssue(issueId: string) {
    openScreen({ screenId: "issue", params: { issueId } });
  }

  function select(next: Selection) {
    setSelection(next);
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

  return (
    <ScrollView
      ref={scrollRef}
      keyboardShouldPersistTaps="handled"
      automaticallyAdjustKeyboardInsets
      style={{ flex: 1, backgroundColor: colors.surface0 }}
      contentContainerStyle={{ padding: layout.compact ? 12 : 24 }}
      refreshControl={<RefreshControl refreshing={refreshing} onRefresh={refresh} tintColor={colors.foregroundMuted} />}
    >
      <View ref={contentRef} style={{ gap: 12 }}>
      <View style={{ flexDirection: layout.compact ? "column" : "row", gap: 12, alignItems: layout.compact ? "stretch" : "flex-start" }}>
        <View style={{ flexDirection: "row", alignItems: "flex-start", flex: layout.compact ? undefined : 1, maxWidth: layout.compact ? undefined : 470 }}>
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
        <View style={{ flexDirection: "row", alignItems: "center", gap: 4 }}>
          <TabButton value="board" label="Board" />
          <TabButton value="queue" label="Queue" />
          <TabButton value="agents" label="Agents" />
          {tab === "board" && (
            <View style={{ flexDirection: "row", alignItems: "center", gap: 6, marginLeft: 8 }}>
              <Text style={{ color: colors.foregroundMuted }}>Done</Text>
              <Switch accessibilityLabel="Show done issues" value={showDone} onValueChange={setShowDone} />
            </View>
          )}
        </View>
      </View>

      {pinnedIds.size > 0 && tree.data && (
        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 6 }}>
          {[...pinnedIds].map((projectId) => {
            const selected = selection.kind === "project" && selection.id === projectId;
            return (
              <Pressable
                key={projectId}
                accessibilityRole="button"
                accessibilityState={{ selected }}
                onPress={() => select({ kind: "project", id: projectId })}
                style={{
                  paddingHorizontal: 10,
                  paddingVertical: 6,
                  borderRadius: 999,
                  borderWidth: 1,
                  borderColor: selected ? colors.accent : colors.border,
                  backgroundColor: selected ? colors.surface2 : colors.surface1,
                }}
              >
                <Text numberOfLines={1} style={{ color: colors.foreground, maxWidth: 220 }}>
                  {selectionLabel(tree.data, { kind: "project", id: projectId })}
                </Text>
              </Pressable>
            );
          })}
        </ScrollView>
      )}

      {error ? (
        <Text style={{ color: colors.statusDanger }}>
          Refresh failed: {error.message}
          {active.dataUpdatedAt ? `. Showing data from ${formatTime(active.dataUpdatedAt)}.` : ""}
        </Text>
      ) : (
        active.dataUpdatedAt > 0 && (
          <Text style={{ color: colors.foregroundMuted, fontSize: 12 }}>Updated {formatTime(active.dataUpdatedAt)}</Text>
        )
      )}

      {tab === "board" ? (
        issues.data ? (
          <BoardView theme={theme} compact={layout.compact} issues={issues.data} showDone={showDone} onOpenIssue={openIssue} />
        ) : (
          !error && <Loading />
        )
      ) : tab === "queue" ? (
        issues.data ? (
          <QueueView
            theme={theme}
            issues={issues.data}
            pendingSends={pendingSends}
            failedReplies={failedReplies}
            sendInBackground={sendInBackground}
            onRevealComposer={() => scrollRef.current?.scrollToEnd({ animated: true })}
            onScrollToView={(target) => scrollToView(scrollRef, contentRef, target)}
            onRefresh={() => void issues.refetch()}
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
    </ScrollView>
  );
}
