import { PrChips, usePrsByIssue } from "./pr-list";
import type { PluginTheme } from "@getpaseo/plugin";
import { Icon, ScrollView as HostScrollView } from "@getpaseo/plugin/client/ui";
import { memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type MutableRefObject, type ReactNode } from "react";
import type { ScrollView as NativeScrollView } from "react-native";
import { Animated, PanResponder, Pressable, Text, View } from "react-native";
import type { IssueCard, PrListRow } from "../shared/contracts";
import { activityOf } from "./activity";
import { ActivityBadge } from "./activity-badge";
import { Arrive, isHovered, useArrivals, useWebHover } from "./motion-views";
import { Avatar } from "./avatar";
import { PriorityIcon } from "./card-icons";
import { StatusIcon } from "./status-icon";
import { timeAgo } from "./format";
import { useShortcut, useShortcutScope } from "./shortcut-runtime";

import { BOARD_STEP, COLUMN_GAP, COLUMN_LABELS, columnsToRight, columnWidthFor, groupByCategory, shortCardAge } from "./board";
import { TapTarget } from "./tap-target";
import { avatarSize, cardMetrics, font, heights, iconSize, radii, space, weight } from "./tokens";
import { paletteOf } from "./palette";
import { countRender } from "./perf";
const PREFERRED_PHONE_COLUMN = "in_progress";

export interface BoardViewProps {
  theme: PluginTheme;
  compact: boolean;
  issues: IssueCard[];
  showDone: boolean;
  // Cards drawn per column (issue #128): the first `limit` of each; the rest come as the board
  // scrolls near its end (the section calls `moreRef`) or from the column's "Show more".
  limit: number;
  onShowMore(): void;
  // Set by the board to what shows more, or null when every card is drawn.
  moreRef?: MutableRefObject<(() => void) | null>;
  // A wide board's sideways scroll, kept across a visit to a ticket.
  scrollX?: number;
  onScrollX?(x: number): void;
  // Stable (the cards are memoised on their props).
  onOpenIssue(id: string): void;
  onMoveToColumn?(issue: IssueCard, category: string): void;
  onCreateInColumn?(category: string): void;
  // Shown at the right of the phone's status tabs (the working chip).
  switcherAccessory?: ReactNode;
  // False while the board is kept, hidden, under another section (issue #135): its keys are off.
  active?: boolean;
}

type Column = { category: string; issues: IssueCard[] };

const DRAG_START_PX = 6;

// The phone's column: the one picked, else In Progress when it has cards, else the first with any.
function pickActive(columns: Column[], picked: string | null): Column {
  return (
    columns.find((column) => column.category === picked) ??
    columns.find((column) => column.category === PREFERRED_PHONE_COLUMN && column.issues.length > 0) ??
    columns.find((column) => column.issues.length > 0) ??
    columns[0]
  );
}

type Rect = { category: string; left: number; right: number };

// Memoised like Card: a refresh that brings the same ticket back (an equal object, kept by the
// query's structural sharing) redraws nothing here.
const DraggableCard = memo(function DraggableCard({
  theme,
  issue,
  onOpen,
  measureColumns,
  onHover,
  onMove,
  focused,
  columnWidth,
  prs,
}: {
  theme: PluginTheme;
  issue: IssueCard;
  focused?: boolean;
  columnWidth?: number;
  prs?: PrListRow[];
  onOpen(id: string): void;
  measureColumns(): Promise<Rect[]>;
  onHover(category: string | null): void;
  onMove(issue: IssueCard, category: string): void;
}) {
  const onDrop = (category: string | null) => {
    onHover(null);
    if (category && category !== issue.statusCategory) onMove(issue, category);
  };
  const dropRef = useRef(onDrop);
  dropRef.current = onDrop;
  const offset = useRef(new Animated.ValueXY()).current;
  const columns = useRef<Rect[]>([]);
  const [dragging, setDragging] = useState(false);
  const columnAt = (x: number) => columns.current.find((rect) => x >= rect.left && x <= rect.right)?.category ?? null;
  const responder = useRef(
    PanResponder.create({
      onMoveShouldSetPanResponderCapture: (_, gesture) => Math.abs(gesture.dx) > DRAG_START_PX || Math.abs(gesture.dy) > DRAG_START_PX,
      onPanResponderGrant: () => {
        setDragging(true);
        void measureColumns().then((rects) => (columns.current = rects));
      },
      onPanResponderMove: (_, gesture) => {
        offset.setValue({ x: gesture.dx, y: gesture.dy });
        onHover(columnAt(gesture.moveX));
      },
      onPanResponderRelease: (_, gesture) => {
        setDragging(false);
        dropRef.current(columnAt(gesture.moveX));
        offset.setValue({ x: 0, y: 0 });
      },
      onPanResponderTerminate: () => {
        setDragging(false);
        dropRef.current(null);
        offset.setValue({ x: 0, y: 0 });
      },
    }),
  ).current;
  return (
    <Animated.View
      {...responder.panHandlers}
      style={{ transform: offset.getTranslateTransform(), zIndex: dragging ? 10 : 0, opacity: dragging ? 0.85 : 1 }}
    >
      <Card theme={theme} issue={issue} onOpen={onOpen} focused={focused} columnWidth={columnWidth} prs={prs} />
    </Animated.View>
  );
});

function Chip({ theme, children, label, shrink = false }: { theme: PluginTheme; children: ReactNode; label?: string; shrink?: boolean }) {
  const colors = paletteOf(theme);
  return (
    <View
      accessibilityLabel={label}
      style={{
        flexDirection: "row",
        alignItems: "center",
        gap: space[1],
        maxWidth: 150,
        flexShrink: shrink ? 1 : 0,
        minWidth: shrink ? 40 : undefined,
        paddingHorizontal: space[1.5],
        paddingVertical: 1,
        borderRadius: radii.full,
        borderWidth: 1,
        borderColor: colors.chipBorder,
        backgroundColor: colors.chip,
      }}
    >
      {children}
    </View>
  );
}

const MAX_LABELS = 2;

// `focused`: the card J and K moved to on a wide board (O opens it).
// `columnWidth`: the board column it sits in, when it is one of the wide board's columns.
// Memoised (issue #128): a live refresh redraws only the cards whose ticket changed. `onOpen` is
// stable and `prs` comes from usePrsByIssue, so equal props really are equal.
export const Card = memo(function Card({ theme, issue, onOpen, focused = false, columnWidth, prs = NO_PRS }: { theme: PluginTheme; issue: IssueCard; onOpen(id: string): void; focused?: boolean; columnWidth?: number; prs?: PrListRow[] }) {
  countRender("Card");
  const narrow = columnWidth !== undefined && shortCardAge(columnWidth);
  const colors = paletteOf(theme);
  const customStatus = issue.statusName !== issue.statusCategory && issue.statusName !== COLUMN_LABELS[issue.statusCategory];
  const labels = issue.labels ?? [];
  const chipText = { color: colors.textMuted, ...font.micro, flexShrink: 1 } as const;
  const hasChips = Boolean(issue.projectName) || labels.length > 0 || customStatus || issue.blockedCount > 0;
  const updated = issue.updatedAt ?? issue.lastActivityAt;
  const hover = useWebHover();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`${issue.identifier}: ${issue.title}`}
      accessibilityState={focused ? { selected: true } : undefined}
      onPress={() => onOpen(issue.id)}
      style={(state) => ({
        paddingHorizontal: cardMetrics.paddingHorizontal,
        paddingVertical: cardMetrics.paddingVertical,
        marginBottom: cardMetrics.spacing,
        borderRadius: cardMetrics.radius,
        borderWidth: 1,
        borderColor: focused ? colors.focusRing : colors.border,
        backgroundColor: state.pressed ? colors.pressed : isHovered(state) ? colors.hover : colors.surface,
        ...colors.cardShadow,
        ...hover,
      })}
    >
      <View style={{ flexDirection: "row", alignItems: "center", gap: space[1.5], height: font.caption.lineHeight, marginBottom: cardMetrics.keyGap }}>
        <PriorityIcon theme={theme} priority={issue.priority} />
        <Text numberOfLines={1} style={{ flex: 1, color: colors.textMuted, ...font.caption }}>
          {issue.identifier}
        </Text>
        <ActivityBadge theme={theme} activity={activityOf(issue)} />
      </View>
      <Text numberOfLines={2} style={{ color: colors.text, ...font.cardTitle, fontWeight: weight.medium }}>
        {issue.title}
      </Text>
      {hasChips && (
        <View style={{ flexDirection: "row", gap: space[1], overflow: "hidden", marginTop: cardMetrics.chipGap }}>
          {issue.projectName && (
            <Chip theme={theme} label={`Project ${issue.projectName}`} shrink>
              {issue.projectIcon ? <Text style={{ ...font.micro }}>{issue.projectIcon}</Text> : <Icon name="Box" size={iconSize.xs} color={colors.textMuted} />}
              <Text numberOfLines={1} style={chipText}>
                {issue.projectName}
              </Text>
            </Chip>
          )}
          {labels.slice(0, MAX_LABELS).map((label) => (
            <Chip key={label.id} theme={theme}>
              <View style={{ width: 6, height: 6, borderRadius: radii.xs, backgroundColor: label.color }} />
              <Text numberOfLines={1} style={chipText}>
                {label.name}
              </Text>
            </Chip>
          ))}
          {labels.length > MAX_LABELS && (
            <Chip theme={theme} label={`${labels.length - MAX_LABELS} more labels`}>
              <Text style={chipText}>+{labels.length - MAX_LABELS}</Text>
            </Chip>
          )}
          {customStatus && (
            <Chip theme={theme}>
              <Text numberOfLines={1} style={chipText}>
                {issue.statusName}
              </Text>
            </Chip>
          )}
          {issue.blockedCount > 0 && (
            <Chip theme={theme}>
              <Text style={{ ...chipText, color: colors.warningText }}>Blocked by {issue.blockedCount}</Text>
            </Chip>
          )}
        </View>
      )}
      {(issue.assigneeName || updated || prs.length > 0) && (
        <View style={{ flexDirection: "row", alignItems: "center", gap: space[1.5], minHeight: avatarSize.sm, marginTop: cardMetrics.footerGap }}>
          {issue.assigneeName && (
            <>
              <Avatar theme={theme} name={issue.assigneeName} emoji={issue.assigneeEmoji} size={avatarSize.sm} />
              <Text numberOfLines={1} style={{ flexShrink: 1, color: colors.textMuted, ...font.caption }}>
                {issue.assigneeName}
              </Text>
            </>
          )}
          <View style={{ flex: 1 }} />
          <PrChips theme={theme} issueId={issue.id} rows={prs} />
          {updated && (
            // A narrow column has no room for "Updated": the age alone, on one line.
            <Text accessibilityLabel={`Updated ${timeAgo(updated, { ago: true })}`} numberOfLines={1} style={{ flexShrink: 0, color: colors.textMuted, ...font.caption }}>
              {narrow ? timeAgo(updated, { ago: true }) : `Updated ${timeAgo(updated, { ago: true })}`}
            </Text>
          )}
        </View>
      )}
    </Pressable>
  );
});

const NO_PRS: PrListRow[] = [];

const FADE_WIDTH = 36;
const FADE_STEPS = [0.12, 0.3, 0.5, 0.68, 0.84, 0.96];

// A right-edge fade built from a few translucent strips of the page colour (React Native has no
// gradient primitive). It lets taps through.
function EdgeFade({ color }: { color: string }) {
  return (
    <View pointerEvents="none" style={{ position: "absolute", top: 0, bottom: 0, right: 0, flexDirection: "row", width: FADE_WIDTH }}>
      {FADE_STEPS.map((opacity) => (
        <View key={opacity} style={{ flex: 1, backgroundColor: color, opacity }} />
      ))}
    </View>
  );
}

// A phone's status tab, memoised: drawing more cards into the column redraws no tab (issue #135).
const ColumnTab = memo(function ColumnTab({ theme, category, count, selected, onSelect, onTabLayout }: { theme: PluginTheme; category: string; count: number; selected: boolean; onSelect(category: string): void; onTabLayout(category: string, x: number): void }) {
  return (
    <View onLayout={(event) => onTabLayout(category, event.nativeEvent.layout.x)}>
      <ColumnPill theme={theme} category={category} count={count} selected={selected} onPress={() => onSelect(category)} />
    </View>
  );
});

function ColumnPill({ theme, category, count, selected, onPress }: { theme: PluginTheme; category: string; count: number; selected: boolean; onPress(): void }) {
  const colors = paletteOf(theme);
  const label = COLUMN_LABELS[category] ?? category;
  return (
    <Pressable
      accessibilityRole="tab"
      accessibilityLabel={`${label}, ${count}`}
      accessibilityState={{ selected }}
      onPress={onPress}
      style={{
        flexDirection: "row",
        alignItems: "center",
        gap: space[1.5],
        height: heights.button,
        paddingHorizontal: space[2.5],
        borderRadius: radii.full,
        borderWidth: 1,
        borderColor: selected ? colors.border : "transparent",
        backgroundColor: selected ? colors.surface : colors.control,
      }}
    >
      <StatusIcon theme={theme} category={category} size={iconSize.xs} />
      <Text style={{ color: selected ? colors.text : colors.textMuted, ...font.caption, fontWeight: selected ? weight.semibold : weight.regular }}>{label}</Text>
      <Text style={{ color: colors.textMuted, ...font.caption }}>{count}</Text>
    </Pressable>
  );
}

function EmptyColumn({ theme }: { theme: PluginTheme }) {
  const colors = paletteOf(theme);
  return (
    <View style={{ paddingVertical: space[4], alignItems: "center", borderRadius: radii.lg, borderWidth: 1, borderStyle: "dashed", borderColor: colors.border }}>
      <Text style={{ color: colors.textMuted, ...font.caption }}>No issues</Text>
    </View>
  );
}

// "Show 40 more" under a column whose cards aren't all drawn yet.
function ShowMore({ theme, label, hidden, onPress }: { theme: PluginTheme; label: string; hidden: number; onPress(): void }) {
  const colors = paletteOf(theme);
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`Show more in ${label}, ${hidden} not shown`}
      onPress={onPress}
      style={({ pressed }) => ({ height: heights.button, alignItems: "center", justifyContent: "center", borderRadius: radii.md, backgroundColor: pressed ? colors.pressed : "transparent" })}
    >
      <Text style={{ color: colors.textMuted, ...font.caption }}>Show {Math.min(hidden, BOARD_STEP)} more</Text>
    </Pressable>
  );
}

export function BoardView({ theme, compact, issues, showDone, limit, onShowMore, moreRef, scrollX, onScrollX, onOpenIssue, onMoveToColumn, onCreateInColumn, switcherAccessory, active = true }: BoardViewProps) {
  // A phone shows one column at a time, so Done is just another tab there.
  const columns = useMemo(() => groupByCategory(issues, showDone || compact), [issues, showDone || compact]);
  const [activeCategory, setActiveCategory] = useState<string | null>(null);
  const prsFor = usePrsByIssue();
  // A phone: the selected tab names the column, so it is scrolled into view (the tabs share their row).
  const tabsRef = useRef<NativeScrollView>(null);
  const tabX = useRef(new Map<string, number>());
  const onTabLayout = useCallback((category: string, x: number) => void tabX.current.set(category, x), []);
  const shownCategory = compact ? pickActive(columns, activeCategory).category : null;
  useEffect(() => {
    if (!shownCategory) return;
    const scroll = () => {
      const x = tabX.current.get(shownCategory);
      if (x !== undefined) tabsRef.current?.scrollTo({ x: Math.max(0, x - space[6]), animated: true });
    };
    scroll();
    // The first time, the tabs have no layout yet.
    const timer = setTimeout(scroll, 300);
    return () => clearTimeout(timer);
  }, [shownCategory]);

  if (compact) {
    const active = pickActive(columns, activeCategory);
    const hidden = Math.max(0, active.issues.length - limit);
    if (moreRef) moreRef.current = hidden > 0 ? onShowMore : null;
    return (
      <View style={{ gap: space[2] }}>
        {/* One row (issue #111): the status tabs, then the accessory (the working chip) and New in the
            active column. The tabs get the width those leave and clip to it, so pills never slide
            under them; a fade marks that there is more to scroll to. The selected tab names the
            column and its count, so no row of its own repeats them. */}
        <View style={{ flexDirection: "row", alignItems: "center", gap: space[1.5], zIndex: 20 }}>
          <View style={{ flex: 1, minWidth: 0, overflow: "hidden" }}>
            <HostScrollView ref={tabsRef} horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: space[1], paddingRight: FADE_WIDTH }}>
              {columns.map((column) => (
                <ColumnTab key={column.category} theme={theme} category={column.category} count={column.issues.length} selected={column.category === active.category} onSelect={setActiveCategory} onTabLayout={onTabLayout} />
              ))}
            </HostScrollView>
            <EdgeFade color={paletteOf(theme).page} />
          </View>
          {switcherAccessory}
          {onCreateInColumn && (
            <TapTarget size={heights.chip} label={`New ticket in ${COLUMN_LABELS[active.category] ?? active.category}`} onPress={() => onCreateInColumn(active.category)} face={(pressed) => ({ borderRadius: radii.md, backgroundColor: pressed ? paletteOf(theme).pressed : "transparent" })}>
              <Icon name="Plus" size={iconSize.md} color={paletteOf(theme).textMuted} />
            </TapTarget>
          )}
        </View>
        {active.issues.length === 0 ? (
          <EmptyColumn theme={theme} />
        ) : (
          <View>
            {active.issues.slice(0, limit).map((issue) => (
              <Card key={issue.id} theme={theme} issue={issue} onOpen={onOpenIssue} prs={prsFor(issue.id)} />
            ))}
            {hidden > 0 && <ShowMore theme={theme} label={COLUMN_LABELS[active.category] ?? active.category} hidden={hidden} onPress={onShowMore} />}
          </View>
        )}
      </View>
    );
  }

  return <DesktopBoard theme={theme} active={active} columns={columns} limit={limit} onShowMore={onShowMore} moreRef={moreRef} scrollX={scrollX} onScrollX={onScrollX} prsFor={prsFor} onOpenIssue={onOpenIssue} onMoveToColumn={onMoveToColumn} onCreateInColumn={onCreateInColumn} />;
}

let lastWidth = 0;

function DesktopBoard({
  theme,
  active,
  columns,
  limit,
  onShowMore,
  moreRef,
  scrollX,
  onScrollX,
  prsFor,
  onOpenIssue,
  onMoveToColumn,
  onCreateInColumn,
}: {
  theme: PluginTheme;
  active: boolean;
  columns: Column[];
  limit: number;
  onShowMore(): void;
  moreRef?: MutableRefObject<(() => void) | null>;
  scrollX?: number;
  onScrollX?(x: number): void;
  prsFor(issueId: string): PrListRow[];
  onOpenIssue(id: string): void;
  onMoveToColumn?(issue: IssueCard, category: string): void;
  onCreateInColumn?(category: string): void;
}) {
  const colors = paletteOf(theme);
  const columnRefs = useRef(new Map<string, View>());
  const scroller = useRef<NativeScrollView>(null);
  // The sideways scroll is kept in refs: only the edge fade's "more to the right" is state, so
  // scrolling redraws nothing unless that flips.
  const box = useRef({ width: lastWidth, content: 0, x: scrollX ?? 0 });
  // The last board's width: a board drawn again (back from a ticket) lays its cards out once.
  const [width, setWidth] = useState(lastWidth);
  const columnWidth = columnWidthFor(width);
  const [more, setMore] = useState(0);
  const updateMore = () => {
    const next = columnsToRight(box.current.x, box.current.width, box.current.content, columnWidthFor(box.current.width));
    setMore((current) => (current === next ? current : next));
  };
  const restoreX = useRef(scrollX ?? 0);
  // Shown again after being kept hidden (BoardSection): back to its sideways scroll.
  const wasActive = useRef(active);
  useLayoutEffect(() => {
    if (active && !wasActive.current && box.current.x > 0) scroller.current?.scrollTo({ x: box.current.x, animated: false });
    wasActive.current = active;
  }, [active]);
  const [hover, setHover] = useState<string | null>(null);
  const webHover = useWebHover();
  // Keyboard: J / K walk the cards column by column, O opens the one they rest on. (Arrow keys and
  // Enter are left out: Paseo would hand them to the board while you type in a field.)
  const [focusedId, setFocusedId] = useState<string | null>(null);
  const order = columns.flatMap((column) => column.issues.map((issue) => issue.id));
  const hidden = columns.reduce((most, column) => Math.max(most, column.issues.length - limit), 0);
  if (moreRef) moreRef.current = hidden > 0 ? onShowMore : null;
  // A card that comes into a column after the board was drawn (its status changed, here or by an
  // agent) fades in there (issue #104); the 10 s refresh brings the same cards back and moves none.
  const arrived = useArrivals(columns.flatMap((column) => column.issues.map((issue) => `${column.category}:${issue.id}`)));
  const scope = useShortcutScope("board", active);
  const step = (by: number) => {
    if (order.length === 0) return false;
    const at = focusedId ? order.indexOf(focusedId) : -1;
    const next = order[at < 0 ? (by > 0 ? 0 : order.length - 1) : Math.min(order.length - 1, Math.max(0, at + by))]!;
    // J walking past the drawn cards draws more.
    const column = columns.find((item) => item.issues.some((issue) => issue.id === next));
    if (column && column.issues.findIndex((issue) => issue.id === next) >= limit) onShowMore();
    setFocusedId(next);
  };
  useShortcut("board.next", () => step(1), { scope });
  useShortcut("board.previous", () => step(-1), { scope });
  useShortcut("board.open", () => (focusedId && order.includes(focusedId) ? onOpenIssue(focusedId) : false), { scope });

  const measureColumns = useCallback(
    (): Promise<Rect[]> =>
      Promise.all(
        [...columnRefs.current].map(
          ([category, view]) => new Promise<Rect>((resolve) => view.measureInWindow((x, _y, w) => resolve({ category, left: x, right: x + w }))),
        ),
      ),
    [],
  );
  const moveRef = useRef(onMoveToColumn);
  moveRef.current = onMoveToColumn;
  const onMove = useCallback((issue: IssueCard, category: string) => moveRef.current?.(issue, category), []);

  return (
    <View>
    <HostScrollView
      ref={scroller}
      horizontal
      scrollEventThrottle={32}
      onLayout={(event) => {
        // Hidden under another section (no size): keep the columns as they are.
        if (event.nativeEvent.layout.width === 0) return;
        box.current.width = lastWidth = event.nativeEvent.layout.width;
        setWidth(event.nativeEvent.layout.width);
        updateMore();
      }}
      onContentSizeChange={(contentWidth) => {
        box.current.content = contentWidth;
        // Back from a ticket: the columns sit where they were once they are wide enough again.
        if (restoreX.current > 0 && contentWidth > restoreX.current) {
          scroller.current?.scrollTo({ x: restoreX.current, animated: false });
          restoreX.current = 0;
        }
        updateMore();
      }}
      onScroll={(event) => {
        if (!active) return;
        box.current.x = event.nativeEvent.contentOffset.x;
        onScrollX?.(box.current.x);
        updateMore();
      }}
      contentContainerStyle={{ gap: COLUMN_GAP, alignItems: "flex-start" }}
    >
      {columns.map((column) => (
        <View
          key={column.category}
          ref={(view) => {
            if (view) columnRefs.current.set(column.category, view);
            else columnRefs.current.delete(column.category);
          }}
          style={{
            width: columnWidth,
            minHeight: 120,
            borderRadius: radii.xl,
            padding: space[1],
            backgroundColor: hover === column.category ? colors.hover : colors.column,
            ...webHover,
          }}
        >
          <View style={{ flexDirection: "row", alignItems: "center", gap: space[1.5], height: heights.button, marginBottom: space[2], paddingHorizontal: space[1.5] }}>
            <StatusIcon theme={theme} category={column.category} size={iconSize.xs} />
            <Text style={{ color: colors.text, fontWeight: weight.semibold, ...font.caption }}>{COLUMN_LABELS[column.category]}</Text>
            <Text style={{ color: colors.textMuted, ...font.caption, marginLeft: space[0.5] }}>{column.issues.length}</Text>
            <View style={{ flex: 1 }} />
            {onCreateInColumn && (
              <TapTarget size={heights.chip} label={`New ticket in ${COLUMN_LABELS[column.category]}`} onPress={() => onCreateInColumn(column.category)} face={(pressed) => ({ borderRadius: radii.md, backgroundColor: pressed ? colors.pressed : "transparent" })}>
                <Icon name="Plus" size={iconSize.sm} color={colors.textMuted} />
              </TapTarget>
            )}
          </View>
          {column.issues.length === 0 && <EmptyColumn theme={theme} />}
          {column.issues.slice(0, limit).map((issue) => (
            <Arrive key={issue.id} animate={arrived.has(`${column.category}:${issue.id}`)}>
            {onMoveToColumn ? (
              <DraggableCard
                key={issue.id}
                theme={theme}
                issue={issue}
                focused={issue.id === focusedId}
                columnWidth={columnWidth}
                prs={prsFor(issue.id)}
                onOpen={onOpenIssue}
                measureColumns={measureColumns}
                onHover={setHover}
                onMove={onMove}
              />
            ) : (
              <Card key={issue.id} theme={theme} issue={issue} focused={issue.id === focusedId} onOpen={onOpenIssue} columnWidth={columnWidth} prs={prsFor(issue.id)} />
            )}
            </Arrive>
          ))}
          {column.issues.length > limit && <ShowMore theme={theme} label={COLUMN_LABELS[column.category] ?? column.category} hidden={column.issues.length - limit} onPress={onShowMore} />}
        </View>
      ))}
    </HostScrollView>
    {more > 0 && <EdgeFade color={colors.page} />}
    </View>
  );
}
