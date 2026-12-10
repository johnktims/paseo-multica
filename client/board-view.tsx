import { PrChips, usePrsFor } from "./pr-list";
import type { PluginTheme } from "@getpaseo/plugin";
import { Icon, ScrollView as HostScrollView } from "@getpaseo/plugin/client/ui";
import { useEffect, useRef, useState, type ReactNode } from "react";
import type { ScrollView as NativeScrollView } from "react-native";
import { Animated, PanResponder, Pressable, Text, View } from "react-native";
import type { IssueCard } from "../shared/contracts";
import { activityOf } from "./activity";
import { ActivityBadge } from "./activity-badge";
import { Arrive, isHovered, useArrivals, useWebHover } from "./motion-views";
import { Avatar } from "./avatar";
import { PriorityIcon } from "./card-icons";
import { StatusIcon } from "./status-icon";
import { timeAgo } from "./format";
import { useShortcut, useShortcutScope } from "./shortcut-runtime";

import { COLUMN_GAP, COLUMN_LABELS, columnsToRight, columnWidthFor, groupByCategory, shortCardAge } from "./board";
import { TapTarget } from "./tap-target";
import { avatarSize, cardMetrics, font, heights, iconSize, radii, space, weight } from "./tokens";
import { paletteOf } from "./palette";
import { countRender } from "./perf";
const PREFERRED_PHONE_COLUMN = "in_progress";

interface BoardViewProps {
  theme: PluginTheme;
  compact: boolean;
  issues: IssueCard[];
  showDone: boolean;
  onOpenIssue(id: string): void;
  onMoveToColumn?(issue: IssueCard, category: string): void;
  onCreateInColumn?(category: string): void;
  // Shown at the right of the phone's status tabs (the working chip).
  switcherAccessory?: ReactNode;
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

function DraggableCard({
  theme,
  issue,
  onPress,
  measureColumns,
  onHover,
  onDrop,
  focused,
  columnWidth,
}: {
  theme: PluginTheme;
  issue: IssueCard;
  focused?: boolean;
  columnWidth?: number;
  onPress(): void;
  measureColumns(): Promise<Rect[]>;
  onHover(category: string | null): void;
  onDrop(category: string | null): void;
}) {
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
        onDrop(columnAt(gesture.moveX));
        offset.setValue({ x: 0, y: 0 });
      },
      onPanResponderTerminate: () => {
        setDragging(false);
        onDrop(null);
        offset.setValue({ x: 0, y: 0 });
      },
    }),
  ).current;
  return (
    <Animated.View
      {...responder.panHandlers}
      style={{ transform: offset.getTranslateTransform(), zIndex: dragging ? 10 : 0, opacity: dragging ? 0.85 : 1 }}
    >
      <Card theme={theme} issue={issue} onPress={onPress} focused={focused} columnWidth={columnWidth} />
    </Animated.View>
  );
}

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
export function Card({ theme, issue, onPress, focused = false, columnWidth }: { theme: PluginTheme; issue: IssueCard; onPress(): void; focused?: boolean; columnWidth?: number }) {
  countRender("Card");
  const narrow = columnWidth !== undefined && shortCardAge(columnWidth);
  const colors = paletteOf(theme);
  const customStatus = issue.statusName !== issue.statusCategory && issue.statusName !== COLUMN_LABELS[issue.statusCategory];
  const labels = issue.labels ?? [];
  const chipText = { color: colors.textMuted, ...font.micro, flexShrink: 1 } as const;
  const hasChips = Boolean(issue.projectName) || labels.length > 0 || customStatus || issue.blockedCount > 0;
  const updated = issue.updatedAt ?? issue.lastActivityAt;
  const prs = usePrsFor(issue.id);
  const hover = useWebHover();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`${issue.identifier}: ${issue.title}`}
      accessibilityState={focused ? { selected: true } : undefined}
      onPress={onPress}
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
          <PrChips theme={theme} issueId={issue.id} />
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
}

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

function ColumnPill({ theme, column, selected, onPress }: { theme: PluginTheme; column: Column; selected: boolean; onPress(): void }) {
  const colors = paletteOf(theme);
  const label = COLUMN_LABELS[column.category] ?? column.category;
  return (
    <Pressable
      accessibilityRole="tab"
      accessibilityLabel={`${label}, ${column.issues.length}`}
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
      <StatusIcon theme={theme} category={column.category} size={iconSize.xs} />
      <Text style={{ color: selected ? colors.text : colors.textMuted, ...font.caption, fontWeight: selected ? weight.semibold : weight.regular }}>{label}</Text>
      <Text style={{ color: colors.textMuted, ...font.caption }}>{column.issues.length}</Text>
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

export function BoardView({ theme, compact, issues, showDone, onOpenIssue, onMoveToColumn, onCreateInColumn, switcherAccessory }: BoardViewProps) {
  // A phone shows one column at a time, so Done is just another tab there.
  const columns = groupByCategory(issues, showDone || compact);
  const [activeCategory, setActiveCategory] = useState<string | null>(null);
  // A phone: the selected tab names the column, so it is scrolled into view (the tabs share their row).
  const tabsRef = useRef<NativeScrollView>(null);
  const tabX = useRef(new Map<string, number>());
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
                <View key={column.category} onLayout={(event) => tabX.current.set(column.category, event.nativeEvent.layout.x)}>
                  <ColumnPill theme={theme} column={column} selected={column.category === active.category} onPress={() => setActiveCategory(column.category)} />
                </View>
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
          <View>{active.issues.map((issue) => <Card key={issue.id} theme={theme} issue={issue} onPress={() => onOpenIssue(issue.id)} />)}</View>
        )}
      </View>
    );
  }

  return <DesktopBoard theme={theme} columns={columns} onOpenIssue={onOpenIssue} onMoveToColumn={onMoveToColumn} onCreateInColumn={onCreateInColumn} />;
}

function DesktopBoard({
  theme,
  columns,
  onOpenIssue,
  onMoveToColumn,
  onCreateInColumn,
}: {
  theme: PluginTheme;
  columns: Column[];
  onOpenIssue(id: string): void;
  onMoveToColumn?(issue: IssueCard, category: string): void;
  onCreateInColumn?(category: string): void;
}) {
  const colors = paletteOf(theme);
  const columnRefs = useRef(new Map<string, View>());
  const scroller = useRef<NativeScrollView>(null);
  const [view, setView] = useState({ width: 0, content: 0, x: 0 });
  const columnWidth = columnWidthFor(view.width);
  const more = columnsToRight(view.x, view.width, view.content, columnWidth);
  const [hover, setHover] = useState<string | null>(null);
  const webHover = useWebHover();
  // Keyboard: J / K walk the cards column by column, O opens the one they rest on. (Arrow keys and
  // Enter are left out: Paseo would hand them to the board while you type in a field.)
  const [focusedId, setFocusedId] = useState<string | null>(null);
  const order = columns.flatMap((column) => column.issues.map((issue) => issue.id));
  // A card that comes into a column after the board was drawn (its status changed, here or by an
  // agent) fades in there (issue #104); the 10 s refresh brings the same cards back and moves none.
  const arrived = useArrivals(columns.flatMap((column) => column.issues.map((issue) => `${column.category}:${issue.id}`)));
  const scope = useShortcutScope("board");
  const step = (by: number) => {
    if (order.length === 0) return false;
    const at = focusedId ? order.indexOf(focusedId) : -1;
    setFocusedId(order[at < 0 ? (by > 0 ? 0 : order.length - 1) : Math.min(order.length - 1, Math.max(0, at + by))]);
  };
  useShortcut("board.next", () => step(1), { scope });
  useShortcut("board.previous", () => step(-1), { scope });
  useShortcut("board.open", () => (focusedId && order.includes(focusedId) ? onOpenIssue(focusedId) : false), { scope });

  function measureColumns(): Promise<Rect[]> {
    return Promise.all(
      [...columnRefs.current].map(
        ([category, view]) => new Promise<Rect>((resolve) => view.measureInWindow((x, _y, width) => resolve({ category, left: x, right: x + width }))),
      ),
    );
  }

  return (
    <View>
    <HostScrollView
      ref={scroller}
      horizontal
      scrollEventThrottle={32}
      onLayout={(event) => setView((current) => ({ ...current, width: event.nativeEvent.layout.width }))}
      onContentSizeChange={(width) => setView((current) => ({ ...current, content: width }))}
      onScroll={(event) => setView((current) => ({ ...current, x: event.nativeEvent.contentOffset.x }))}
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
          {column.issues.map((issue) => (
            <Arrive key={issue.id} animate={arrived.has(`${column.category}:${issue.id}`)}>
            {onMoveToColumn ? (
              <DraggableCard
                key={issue.id}
                theme={theme}
                issue={issue}
                focused={issue.id === focusedId}
                columnWidth={columnWidth}
                onPress={() => onOpenIssue(issue.id)}
                measureColumns={measureColumns}
                onHover={setHover}
                onDrop={(category) => {
                  setHover(null);
                  if (category && category !== issue.statusCategory) onMoveToColumn(issue, category);
                }}
              />
            ) : (
              <Card key={issue.id} theme={theme} issue={issue} focused={issue.id === focusedId} onPress={() => onOpenIssue(issue.id)} columnWidth={columnWidth} />
            )}
            </Arrive>
          ))}
        </View>
      ))}
    </HostScrollView>
    {more > 0 && <EdgeFade color={colors.page} />}
    </View>
  );
}
