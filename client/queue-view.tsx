import type { PluginTheme } from "@getpaseo/plugin";
import { Icon } from "@getpaseo/plugin/client/ui";
import { useRef, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { Pressable, RefreshControl, ScrollView, Text, View } from "react-native";
import type { IssueCard } from "../shared/contracts";
import { COLUMN_LABELS } from "./board";
import { IssueDetail } from "./issue-detail";
import { KeyboardAwareScrollView, KeyboardAwareView } from "./keyboard";
import { scrollToView } from "./scroll";
import { TicketHeader } from "./ticket-header";
import { buildQueue, categoriesIncluding, QUEUE_ORDER, queuePages, wrapIndex } from "./queue";
import { AssigneeChips, useAssigneeFilter, useMe } from "./assignee-chips";
import { useOutboxEntries } from "./outbox-store";
import { useUpdateViewPrefs, useViewPrefs } from "./view-prefs";
import { useKey } from "./source";
import { buttonBox, buttonLabel, font, iconSize, radii, space, weight } from "./tokens";

interface QueueViewProps {
  theme: PluginTheme;
  issues: IssueCard[];
  initialIssueId: string;
  scope: string;
  compact: boolean;
  onRefresh(): Promise<unknown>;
  onOpenPr(repo: string, number: number, issueId: string): void;
}

export function QueueView({ theme, issues, initialIssueId, scope, compact, onRefresh, onOpenPr }: QueueViewProps) {
  const updateViewPrefs = useUpdateViewPrefs();
  const qk = useKey();
  const { colors } = theme;
  const scrollRef = useRef<ScrollView>(null);
  const contentRef = useRef<View>(null);
  const onRevealComposer = () => scrollRef.current?.scrollToEnd({ animated: true });
  const onScrollToView = (target: View) => scrollToView(scrollRef, contentRef, target);
  const queryClient = useQueryClient();
  const [refreshing, setRefreshing] = useState(false);
  const pendingSends = useOutboxEntries().filter((entry) => entry.status === "queued" || entry.status === "sending").length;
  const savedCategories = useViewPrefs().prefs.categories;
  const [categories, setCategories] = useState<string[]>(() =>
    categoriesIncluding(savedCategories, issues.find((issue) => issue.id === initialIssueId)?.statusCategory),
  );
  const [frozen, setFrozen] = useState<IssueCard[] | null>(null);
  const [position, setPosition] = useState<number | null>(null);
  const me = useMe();
  const assigned = useAssigneeFilter(issues, me, initialIssueId) ?? [];
  const queue = frozen ?? buildQueue(assigned, categories);
  const index = Math.min(
    position ??
      Math.max(
        0,
        queue.findIndex((issue) => issue.id === initialIssueId),
      ),
    Math.max(0, queue.length - 1),
  );
  const current = queue[index];

  function refreshCurrent() {
    setRefreshing(true);
    const id = current?.id;
    const keys = id ? [qk("issue", id), qk("comments", id), qk("ticket-prs", id)] : [];
    void Promise.all([...keys.map((queryKey) => queryClient.refetchQueries({ queryKey })), onRefresh()]).finally(() => setRefreshing(false));
  }

  function moveTo(next: number) {
    if (!frozen) setFrozen(queue);
    const wrapped = wrapIndex(next, queue.length);
    setPosition(wrapped);
    const ticket = queue[wrapped];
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
    const page = Math.round(offsetX / pageWidth);
    const landed = pages.slots[page];
    if (landed !== undefined && page !== pages.currentPage) moveTo(landed);
  }

  function Preview({ slot }: { slot: number }) {
    const issue = queue[slot];
    return (
      <View style={{ padding: space[3], borderRadius: radii.lg, backgroundColor: colors.surface1, gap: space[1] }}>
        <Text style={{ ...font.body, color: colors.foregroundMuted }}>{issue?.identifier}</Text>
        <Text style={{ color: colors.foreground, ...font.title, fontWeight: weight.semibold }}>{issue?.title}</Text>
      </View>
    );
  }

  function Arrow({ direction }: { direction: -1 | 1 }) {
    const disabled = queue.length <= 1;
    return (
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={direction < 0 ? "Previous ticket" : "Next ticket"}
        accessibilityState={{ disabled }}
        disabled={disabled}
        onPress={() => moveTo(index + direction)}
        style={{ padding: space[2], borderRadius: radii.full, backgroundColor: colors.surface2, opacity: disabled ? 0.4 : 1 }}
      >
        <Icon name={direction < 0 ? "ChevronLeft" : "ChevronRight"} size={iconSize.xl} color={colors.foreground} />
      </Pressable>
    );
  }

  return (
    <KeyboardAwareView style={{ flex: 1, backgroundColor: colors.surface0 }}>
      <View
        style={{
          gap: space[2],
          paddingHorizontal: compact ? space[3] : space[6],
          paddingVertical: space[2.5],
          borderBottomWidth: 1,
          borderBottomColor: colors.border,
          backgroundColor: colors.surface0,
        }}
      >
        <View style={{ flexDirection: "row", alignItems: "center", gap: space[2.5] }}>
          <Arrow direction={-1} />
          <Text style={{ ...font.body, flex: 1, textAlign: "center", color: colors.foreground }}>
            {queue.length === 0 ? "No tickets" : `${index + 1} of ${queue.length}`}
            {pendingSends > 0 ? <Text style={{ color: colors.foregroundMuted }}>{`  ·  Sending ${pendingSends}…`}</Text> : null}
          </Text>
          <Arrow direction={1} />
        </View>
        {current && <TicketHeader theme={theme} ticket={current} />}
      </View>
      <KeyboardAwareScrollView
        ref={scrollRef}
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={refreshCurrent} tintColor={colors.foregroundMuted} />}
        style={{ flex: 1 }}
        contentContainerStyle={{ padding: compact ? space[3] : space[6] }}
      >
        <View ref={contentRef} style={{ gap: space[3] }}>
          {me && <AssigneeChips theme={theme} issues={issues} me={me} onToggle={() => restart()} />}
          {(
          <View style={{ flexDirection: "row", flexWrap: "wrap", gap: space[1.5] }}>
            {QUEUE_ORDER.map((category) => {
              const selected = categories.includes(category);
              return (
                <Pressable
                  key={category}
                  accessibilityRole="checkbox"
                  accessibilityState={{ checked: selected }}
                  onPress={() => toggleCategory(category)}
                  style={{
                    paddingHorizontal: space[2.5],
                    paddingVertical: space[1.5],
                    borderRadius: radii.full,
                    borderWidth: 1,
                    borderColor: selected ? colors.accent : colors.border,
                    backgroundColor: selected ? colors.accent : colors.surface1,
                  }}
                >
                  <Text style={{ ...font.body, color: selected ? colors.accentForeground : colors.foreground }}>{COLUMN_LABELS[category]}</Text>
                </Pressable>
              );
            })}
          </View>
          )}
          <View onLayout={(event) => setPageWidth(event.nativeEvent.layout.width)}>
            {queue.length === 0 && (
              <View style={{ alignItems: "center", gap: space[3], paddingVertical: space[8] }}>
                <Text style={{ color: colors.foreground, ...font.heading }}>
                  Nothing matches the selected statuses.
                </Text>
                <Pressable
                  accessibilityRole="button"
                  onPress={() => {
                    onRefresh();
                    restart();
                  }}
                  style={{ ...buttonBox(compact), backgroundColor: colors.accent }}
                >
                  <Text style={{ ...buttonLabel, color: colors.accentForeground }}>Refresh queue</Text>
                </Pressable>
              </View>
            )}
            {pageWidth > 0 && queue.length > 0 && (
              <ScrollView
                key={pagerKey}
                horizontal
                keyboardShouldPersistTaps="handled"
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
                {pages.slots.map((slot, page) => (
                  <View key={page} style={{ width: pageWidth }}>
                    {page !== pages.currentPage ? (
                      <Preview slot={slot} />
                    ) : (
                      current && (
                      <IssueDetail
                        onOpenPr={(repo, number) => onOpenPr(repo, number, current.id)}
                        key={current.id}
                        theme={theme}
                        issueId={current.id}
                        onRevealComposer={onRevealComposer}
                        onScrollToView={onScrollToView}
                        background={{ sent: () => moveTo(index + 1) }}
                      />
                      )
                    )}
                  </View>
                ))}
              </ScrollView>
            )}
          </View>
        </View>
      </KeyboardAwareScrollView>
    </KeyboardAwareView>
  );
}
