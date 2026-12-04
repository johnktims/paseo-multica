import type { PluginTheme } from "@getpaseo/plugin";
import { Icon } from "@getpaseo/plugin/client/ui";
import { useRef, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { Pressable, RefreshControl, ScrollView, Text, View } from "react-native";
import type { InboxQueueEntry, IssueCard } from "../shared/contracts";
import { COLUMN_LABELS } from "./board";
import type { QueuedReply } from "./issue-chat";
import { IssueDetail } from "./issue-detail";
import { scrollToView } from "./scroll";
import { TicketHeader } from "./ticket-header";
import { InboxStrip, type InboxMove } from "./inbox-strip";
import { buildQueue, categoriesIncluding, QUEUE_ORDER, queuePages } from "./queue";
import { AssigneeChips, useAssigneeFilter, useMe } from "./assignee-chips";
import { useSession } from "./session";
import { updateViewPrefs, useViewPrefs } from "./view-prefs";

interface QueueViewProps {
  theme: PluginTheme;
  issues: IssueCard[];
  initialIssueId: string;
  scope: string;
  onSendReply(reply: QueuedReply): void;
  compact: boolean;
  onRefresh(): Promise<unknown>;
  onOpenPr(repo: string, number: number, issueId: string): void;
  inbox?: { entries: InboxQueueEntry[]; onMove(entry: InboxQueueEntry, move: InboxMove): void };
}

export function QueueView({ theme, issues, initialIssueId, scope, onSendReply, compact, onRefresh, onOpenPr, inbox }: QueueViewProps) {
  const { colors } = theme;
  const scrollRef = useRef<ScrollView>(null);
  const contentRef = useRef<View>(null);
  const onRevealComposer = () => scrollRef.current?.scrollToEnd({ animated: true });
  const onScrollToView = (target: View) => scrollToView(scrollRef, contentRef, target);
  const queryClient = useQueryClient();
  const [refreshing, setRefreshing] = useState(false);
  const { pendingSends, failedReplies } = useSession();
  const savedCategories = useViewPrefs().prefs.categories;
  const [categories, setCategories] = useState<string[]>(() =>
    categoriesIncluding(savedCategories, issues.find((issue) => issue.id === initialIssueId)?.statusCategory),
  );
  const [frozen, setFrozen] = useState<IssueCard[] | null>(null);
  const [position, setPosition] = useState<number | null>(null);
  const me = useMe();
  const assigned = useAssigneeFilter(issues, me, initialIssueId) ?? [];
  const queue = frozen ?? (inbox ? inbox.entries.map((entry) => entry.card) : buildQueue(assigned, categories));
  const inboxEntry = (issueId: string | undefined) => inbox?.entries.find((entry) => entry.card.id === issueId);
  const index = Math.min(
    position ??
      Math.max(
        0,
        queue.findIndex((issue) => issue.id === initialIssueId),
      ),
    queue.length,
  );
  const current = queue[index];

  function refreshCurrent() {
    setRefreshing(true);
    const id = current?.id;
    const keys = id ? [["multica", "issue", id], ["multica", "comments", id], ["multica", "ticket-prs", id]] : [];
    void Promise.all([...keys.map((queryKey) => queryClient.refetchQueries({ queryKey })), onRefresh()]).finally(() => setRefreshing(false));
  }

  function moveTo(next: number) {
    if (!frozen) setFrozen(queue);
    const clamped = Math.max(0, Math.min(next, queue.length));
    setPosition(clamped);
    const ticket = queue[clamped];
    if (ticket) updateViewPrefs({ lastTicket: { issueId: ticket.id, scope } });
  }

  function restart(nextCategories = categories) {
    setCategories(nextCategories);
    updateViewPrefs({ categories: nextCategories });
    setFrozen(null);
    setPosition(0);
  }

  function toggleCategory(category: string) {
    restart(categories.includes(category) ? categories.filter((c) => c !== category) : [...categories, category]);
  }

  const [pageWidth, setPageWidth] = useState(0);
  const pagerRef = useRef<ScrollView>(null);
  const positionedPager = useRef<string | null>(null);
  const pages = queuePages(index, queue.length);
  const pagerKey = `${index}:${queue.length}`;

  function showCurrentPage() {
    if (positionedPager.current === pagerKey || !pagerRef.current) return;
    pagerRef.current.scrollTo({ x: pages.currentPage * pageWidth, animated: false });
    positionedPager.current = pagerKey;
  }

  function settleOnPageBoundary(offsetX: number) {
    if (pageWidth > 0 && Math.abs(offsetX - Math.round(offsetX / pageWidth) * pageWidth) < 1) settle(offsetX);
  }

  function settle(offsetX: number) {
    if (pageWidth === 0 || positionedPager.current !== pagerKey) return;
    const landed = pages.slots[Math.round(offsetX / pageWidth)];
    if (landed !== undefined && landed !== index) moveTo(landed);
  }

  function Preview({ slot }: { slot: number }) {
    const issue = queue[slot];
    return (
      <View style={{ padding: 12, borderRadius: 8, backgroundColor: colors.surface1, gap: 4 }}>
        <Text style={{ color: colors.foregroundMuted }}>{issue ? issue.identifier : "End of queue"}</Text>
        <Text style={{ color: colors.foreground, fontSize: 18, fontWeight: "600" }}>
          {issue ? issue.title : "You're through the queue."}
        </Text>
      </View>
    );
  }

  function Arrow({ direction }: { direction: -1 | 1 }) {
    const disabled = direction < 0 ? index === 0 : index >= queue.length;
    return (
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={direction < 0 ? "Previous ticket" : "Next ticket"}
        accessibilityState={{ disabled }}
        disabled={disabled}
        onPress={() => moveTo(index + direction)}
        style={{ padding: 8, borderRadius: 999, backgroundColor: colors.surface2, opacity: disabled ? 0.4 : 1 }}
      >
        <Icon name={direction < 0 ? "ChevronLeft" : "ChevronRight"} size={20} color={colors.foreground} />
      </Pressable>
    );
  }

  return (
    <View style={{ flex: 1, backgroundColor: colors.surface0 }}>
      <View
        style={{
          gap: 8,
          paddingHorizontal: compact ? 12 : 24,
          paddingVertical: 10,
          borderBottomWidth: 1,
          borderBottomColor: colors.border,
          backgroundColor: colors.surface0,
        }}
      >
        <View style={{ flexDirection: "row", alignItems: "center", gap: 10 }}>
          <Arrow direction={-1} />
          <Text style={{ flex: 1, textAlign: "center", color: colors.foreground }}>
            {queue.length === 0 ? "No tickets" : current ? `${index + 1} of ${queue.length}` : `Done · ${queue.length} of ${queue.length}`}
            {pendingSends > 0 ? <Text style={{ color: colors.foregroundMuted }}>{`  ·  Sending ${pendingSends}…`}</Text> : null}
          </Text>
          <Arrow direction={1} />
        </View>
        {current && <TicketHeader theme={theme} ticket={current} />}
        {current && inbox && inboxEntry(current.id) && (
          <InboxStrip
            key={current.id}
            theme={theme}
            entry={inboxEntry(current.id)!}
            onMove={(move) => {
              inbox.onMove(inboxEntry(current.id)!, move);
              moveTo(index + 1);
            }}
          />
        )}
      </View>
      <ScrollView
        ref={scrollRef}
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={refreshCurrent} tintColor={colors.foregroundMuted} />}
        keyboardShouldPersistTaps="handled"
        automaticallyAdjustKeyboardInsets
        style={{ flex: 1 }}
        contentContainerStyle={{ padding: compact ? 12 : 24 }}
      >
        <View ref={contentRef} style={{ gap: 12 }}>
          {!inbox && me && <AssigneeChips theme={theme} issues={issues} me={me} onToggle={() => restart()} />}
          {!inbox && (
          <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 6 }}>
            {QUEUE_ORDER.map((category) => {
              const selected = categories.includes(category);
              return (
                <Pressable
                  key={category}
                  accessibilityRole="checkbox"
                  accessibilityState={{ checked: selected }}
                  onPress={() => toggleCategory(category)}
                  style={{
                    paddingHorizontal: 10,
                    paddingVertical: 6,
                    borderRadius: 999,
                    borderWidth: 1,
                    borderColor: selected ? colors.accent : colors.border,
                    backgroundColor: selected ? colors.accent : colors.surface1,
                  }}
                >
                  <Text style={{ color: selected ? colors.accentForeground : colors.foreground }}>{COLUMN_LABELS[category]}</Text>
                </Pressable>
              );
            })}
          </View>
          )}
          <View onLayout={(event) => setPageWidth(event.nativeEvent.layout.width)}>
            {pageWidth > 0 && (
              <ScrollView
                key={pagerKey}
                horizontal
                pagingEnabled
                directionalLockEnabled
                nestedScrollEnabled
                showsHorizontalScrollIndicator={false}
                contentOffset={{ x: pages.currentPage * pageWidth, y: 0 }}
                ref={pagerRef}
                onLayout={showCurrentPage}
                onContentSizeChange={showCurrentPage}
                onMomentumScrollEnd={(event) => settle(event.nativeEvent.contentOffset.x)}
                onScroll={(event) => settleOnPageBoundary(event.nativeEvent.contentOffset.x)}
                scrollEventThrottle={32}
                contentContainerStyle={{ alignItems: "flex-start" }}
              >
                {pages.slots.map((slot) => (
                  <View key={slot} style={{ width: pageWidth }}>
                    {slot !== index ? (
                      <Preview slot={slot} />
                    ) : current ? (
                      <IssueDetail
                        onOpenPr={(repo, number) => onOpenPr(repo, number, current.id)}
                        key={current.id}
                        theme={theme}
                        issueId={current.id}
                        onRevealComposer={onRevealComposer}
                        onScrollToView={onScrollToView}
                        background={{
                          failed: failedReplies.get(current.id),
                          send: (reply) => {
                            onSendReply(reply);
                            moveTo(index + 1);
                          },
                        }}
                      />
                    ) : (
                      <View style={{ alignItems: "center", gap: 12, paddingVertical: 32 }}>
                        <Text style={{ color: colors.foreground, fontSize: 16 }}>
                          {queue.length === 0 ? (inbox ? "Nothing is waiting on you." : "Nothing matches the selected statuses.") : "You're through the queue."}
                        </Text>
                        <Pressable
                          accessibilityRole="button"
                          onPress={() => {
                            onRefresh();
                            restart();
                          }}
                          style={{ paddingHorizontal: 14, paddingVertical: 8, borderRadius: 6, backgroundColor: colors.accent }}
                        >
                          <Text style={{ color: colors.accentForeground }}>Refresh queue</Text>
                        </Pressable>
                      </View>
                    )}
                  </View>
                ))}
              </ScrollView>
            )}
          </View>
        </View>
      </ScrollView>
    </View>
  );
}
