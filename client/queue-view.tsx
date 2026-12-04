import type { PluginTheme } from "@getpaseo/plugin";
import { Icon } from "@getpaseo/plugin/client/ui";
import { useRef, useState } from "react";
import { Pressable, ScrollView, Text, View } from "react-native";
import type { IssueCard } from "../shared/contracts";
import { COLUMN_LABELS } from "./board";
import type { QueuedReply } from "./issue-chat";
import { IssueDetail } from "./issue-detail";
import { buildQueue, DEFAULT_QUEUE_CATEGORIES, QUEUE_ORDER, queuePages } from "./queue";

interface QueueViewProps {
  theme: PluginTheme;
  issues: IssueCard[];
  pendingSends: number;
  failedReplies: Map<string, QueuedReply & { error: string }>;
  sendInBackground(reply: QueuedReply): void;
  onRevealComposer(): void;
  onScrollToView(target: View): void;
  onRefresh(): void;
}

export function QueueView({
  theme,
  issues,
  pendingSends,
  failedReplies,
  sendInBackground,
  onRevealComposer,
  onScrollToView,
  onRefresh,
}: QueueViewProps) {
  const { colors } = theme;
  const [categories, setCategories] = useState<string[]>(DEFAULT_QUEUE_CATEGORIES);
  const [frozen, setFrozen] = useState<IssueCard[] | null>(null);
  const [position, setPosition] = useState(0);
  const queue = frozen ?? buildQueue(issues, categories);
  const index = Math.min(position, queue.length);
  const current = queue[index];

  function moveTo(next: number) {
    if (!frozen) setFrozen(queue);
    setPosition(Math.max(0, Math.min(next, queue.length)));
  }

  function restart(nextCategories = categories) {
    setCategories(nextCategories);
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
    <View style={{ gap: 12 }}>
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

      <View style={{ flexDirection: "row", alignItems: "center", gap: 10 }}>
        <Arrow direction={-1} />
        <Text style={{ flex: 1, textAlign: "center", color: colors.foreground }}>
          {queue.length === 0 ? "No tickets" : current ? `${index + 1} of ${queue.length}` : `Done · ${queue.length} of ${queue.length}`}
          {pendingSends > 0 ? <Text style={{ color: colors.foregroundMuted }}>{`  ·  Sending ${pendingSends}…`}</Text> : null}
        </Text>
        <Arrow direction={1} />
      </View>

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
                    key={current.id}
                    theme={theme}
                    issueId={current.id}
                    onRevealComposer={onRevealComposer}
                    onScrollToView={onScrollToView}
                    background={{
                      failed: failedReplies.get(current.id),
                      send: (reply) => {
                        sendInBackground(reply);
                        moveTo(index + 1);
                      },
                    }}
                  />
                ) : (
                  <View style={{ alignItems: "center", gap: 12, paddingVertical: 32 }}>
                    <Text style={{ color: colors.foreground, fontSize: 16 }}>
                      {queue.length === 0 ? "Nothing matches the selected statuses." : "You're through the queue."}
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
  );
}
