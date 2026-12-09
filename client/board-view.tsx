import { PrChips, usePrsFor } from "./pr-list";
import type { PluginTheme } from "@getpaseo/plugin";
import { Icon, ScrollView as HostScrollView } from "@getpaseo/plugin/client/ui";
import { useRef, useState, type ReactNode } from "react";
import type { ScrollView as NativeScrollView } from "react-native";
import { Animated, PanResponder, Pressable, Text, View } from "react-native";
import type { IssueCard } from "../shared/contracts";
import { activityOf } from "./activity";
import { ActivityBadge } from "./activity-badge";
import { Avatar } from "./avatar";
import { COLUMN_LABELS, groupByCategory } from "./board";
import { PriorityIcon } from "./card-icons";
import { StatusIcon } from "./status-icon";
import { timeAgo } from "./format";
import { useShortcut, useShortcutScope } from "./shortcut-runtime";

const DESKTOP_COLUMN_WIDTH = 280;
const NARROW_COLUMN_WIDTH = 240;
const COLUMN_GAP = 12;

// Four columns at the wide width (plus their gaps) is what a board needs before 280 px is worth it.
export function columnWidthFor(boardWidth: number): number {
  return boardWidth > 0 && boardWidth < 4.2 * (DESKTOP_COLUMN_WIDTH + COLUMN_GAP - 4) ? NARROW_COLUMN_WIDTH : DESKTOP_COLUMN_WIDTH;
}

// How many columns are cut off or out of sight to the right of the visible part.
export function columnsToRight(scrollX: number, viewWidth: number, contentWidth: number, columnWidth: number): number {
  if (viewWidth <= 0 || contentWidth <= 0) return 0;
  const hidden = contentWidth - (scrollX + viewWidth);
  return hidden > 4 ? Math.ceil((hidden - 4) / (columnWidth + COLUMN_GAP)) : 0;
}
const PREFERRED_PHONE_COLUMN = "in_progress";

interface BoardViewProps {
  theme: PluginTheme;
  compact: boolean;
  issues: IssueCard[];
  showDone: boolean;
  onOpenIssue(id: string): void;
  onMoveToColumn?(issue: IssueCard, category: string): void;
  onCreateInColumn?(category: string): void;
  // Shown at the right of the phone's active-column row, so the status tabs get the full width (the filter button and working chip).
  switcherAccessory?: ReactNode;
}

type Column = { category: string; issues: IssueCard[] };

const DRAG_START_PX = 6;

type Rect = { category: string; left: number; right: number };

function DraggableCard({
  theme,
  issue,
  onPress,
  measureColumns,
  onHover,
  onDrop,
  focused,
}: {
  theme: PluginTheme;
  issue: IssueCard;
  focused?: boolean;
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
      <Card theme={theme} issue={issue} onPress={onPress} focused={focused} />
    </Animated.View>
  );
}

function Chip({ theme, children, label, shrink = false }: { theme: PluginTheme; children: ReactNode; label?: string; shrink?: boolean }) {
  const { colors } = theme;
  return (
    <View
      accessibilityLabel={label}
      style={{
        flexDirection: "row",
        alignItems: "center",
        gap: 4,
        maxWidth: 150,
        flexShrink: shrink ? 1 : 0,
        minWidth: shrink ? 40 : undefined,
        paddingHorizontal: 6,
        paddingVertical: 1,
        borderRadius: 999,
        borderWidth: 1,
        borderColor: colors.border,
        backgroundColor: colors.surface0,
      }}
    >
      {children}
    </View>
  );
}

const MAX_LABELS = 2;

// `focused`: the card J and K moved to on a wide board (O opens it).
export function Card({ theme, issue, onPress, focused = false }: { theme: PluginTheme; issue: IssueCard; onPress(): void; focused?: boolean }) {
  const { colors } = theme;
  const customStatus = issue.statusName !== issue.statusCategory && issue.statusName !== COLUMN_LABELS[issue.statusCategory];
  const labels = issue.labels ?? [];
  const chipText = { color: colors.foregroundMuted, fontSize: 11, flexShrink: 1 } as const;
  const hasChips = Boolean(issue.projectName) || labels.length > 0 || customStatus || issue.blockedCount > 0;
  const updated = issue.updatedAt ?? issue.lastActivityAt;
  const prs = usePrsFor(issue.id);
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`${issue.identifier}: ${issue.title}`}
      accessibilityState={focused ? { selected: true } : undefined}
      onPress={onPress}
      style={({ pressed }) => ({
        paddingHorizontal: 10,
        paddingVertical: 8,
        marginBottom: 6,
        borderRadius: 8,
        borderWidth: 1,
        borderColor: focused ? colors.accent : colors.border,
        backgroundColor: pressed ? colors.surface2 : colors.surface1,
        gap: 5,
      })}
    >
      <View style={{ flexDirection: "row", alignItems: "center", gap: 6, minHeight: 16 }}>
        <PriorityIcon theme={theme} priority={issue.priority} />
        <Text numberOfLines={1} style={{ flex: 1, color: colors.foregroundMuted, fontSize: 12 }}>
          {issue.identifier}
        </Text>
        <ActivityBadge theme={theme} activity={activityOf(issue)} />
      </View>
      <Text numberOfLines={2} style={{ color: colors.foreground, fontSize: 14, fontWeight: "500", lineHeight: 19 }}>
        {issue.title}
      </Text>
      {hasChips && (
        <View style={{ flexDirection: "row", gap: 4, overflow: "hidden" }}>
          {issue.projectName && (
            <Chip theme={theme} label={`Project ${issue.projectName}`} shrink>
              {issue.projectIcon ? <Text style={{ fontSize: 10 }}>{issue.projectIcon}</Text> : <Icon name="Box" size={11} color={colors.foregroundMuted} />}
              <Text numberOfLines={1} style={chipText}>
                {issue.projectName}
              </Text>
            </Chip>
          )}
          {labels.slice(0, MAX_LABELS).map((label) => (
            <Chip key={label.id} theme={theme}>
              <View style={{ width: 6, height: 6, borderRadius: 3, backgroundColor: label.color }} />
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
              <Text style={{ ...chipText, color: colors.statusWarning }}>Blocked by {issue.blockedCount}</Text>
            </Chip>
          )}
        </View>
      )}
      {(issue.assigneeName || updated || prs.length > 0) && (
        <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
          {issue.assigneeName && (
            <>
              <Avatar theme={theme} name={issue.assigneeName} emoji={issue.assigneeEmoji} size={16} />
              <Text numberOfLines={1} style={{ flexShrink: 1, color: colors.foregroundMuted, fontSize: 12 }}>
                {issue.assigneeName}
              </Text>
            </>
          )}
          <View style={{ flex: 1 }} />
          <PrChips theme={theme} issueId={issue.id} />
          {updated && <Text style={{ color: colors.foregroundMuted, fontSize: 11 }}>Updated {timeAgo(updated, { ago: true })}</Text>}
        </View>
      )}
    </Pressable>
  );
}

const FADE_WIDTH = 24;
const FADE_STEPS = [0.2, 0.45, 0.7, 0.9];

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
  const { colors } = theme;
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
        gap: 5,
        height: 30,
        paddingHorizontal: 9,
        borderRadius: 999,
        borderWidth: 1,
        borderColor: selected ? colors.border : "transparent",
        backgroundColor: selected ? colors.surface1 : colors.surface2,
      }}
    >
      <StatusIcon theme={theme} category={column.category} size={13} />
      <Text style={{ color: selected ? colors.foreground : colors.foregroundMuted, fontSize: selected ? 13 : 12, fontWeight: selected ? "600" : "400" }}>{label}</Text>
      <Text style={{ color: colors.foregroundMuted, fontSize: 12 }}>{column.issues.length}</Text>
    </Pressable>
  );
}

function EmptyColumn({ theme }: { theme: PluginTheme }) {
  const { colors } = theme;
  return (
    <View style={{ paddingVertical: 18, alignItems: "center", borderRadius: 8, borderWidth: 1, borderStyle: "dashed", borderColor: colors.border }}>
      <Text style={{ color: colors.foregroundMuted, fontSize: 12 }}>No issues</Text>
    </View>
  );
}

export function BoardView({ theme, compact, issues, showDone, onOpenIssue, onMoveToColumn, onCreateInColumn, switcherAccessory }: BoardViewProps) {
  // A phone shows one column at a time, so Done is just another tab there.
  const columns = groupByCategory(issues, showDone || compact);
  const [activeCategory, setActiveCategory] = useState<string | null>(null);

  if (compact) {
    const active =
      columns.find((column) => column.category === activeCategory) ??
      columns.find((column) => column.category === PREFERRED_PHONE_COLUMN && column.issues.length > 0) ??
      columns.find((column) => column.issues.length > 0) ??
      columns[0];
    return (
      <View style={{ gap: 10 }}>
        <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
          {/* The switcher gets the width the accessory leaves and clips to it, so pills never
              slide under the filter button; a fade marks that there is more to scroll to. */}
          <View style={{ flex: 1, minWidth: 0, overflow: "hidden" }}>
            <HostScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 4, paddingRight: FADE_WIDTH }}>
              {columns.map((column) => (
                <ColumnPill
                  key={column.category}
                  theme={theme}
                  column={column}
                  selected={column.category === active.category}
                  onPress={() => setActiveCategory(column.category)}
                />
              ))}
            </HostScrollView>
            <EdgeFade color={theme.colors.surface0} />
          </View>
        </View>
        <View style={{ flexDirection: "row", alignItems: "center", gap: 6, minHeight: 28, paddingHorizontal: 2, zIndex: 20 }}>
          <StatusIcon theme={theme} category={active.category} />
          <Text style={{ color: theme.colors.foreground, fontWeight: "600", fontSize: 13 }}>{COLUMN_LABELS[active.category] ?? active.category}</Text>
          <Text style={{ color: theme.colors.foregroundMuted, fontSize: 13 }}>{active.issues.length}</Text>
          <View style={{ flex: 1 }} />
          {switcherAccessory}
          {onCreateInColumn && (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={`New ticket in ${COLUMN_LABELS[active.category] ?? active.category}`}
              onPress={() => onCreateInColumn(active.category)}
              hitSlop={10}
              style={({ pressed }) => ({ padding: 4, borderRadius: 6, backgroundColor: pressed ? theme.colors.surface2 : "transparent" })}
            >
              <Icon name="Plus" size={16} color={theme.colors.foregroundMuted} />
            </Pressable>
          )}
        </View>
        {active.issues.length === 0 ? (
          <EmptyColumn theme={theme} />
        ) : (
          active.issues.map((issue) => <Card key={issue.id} theme={theme} issue={issue} onPress={() => onOpenIssue(issue.id)} />)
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
  const { colors } = theme;
  const columnRefs = useRef(new Map<string, View>());
  const scroller = useRef<NativeScrollView>(null);
  const [view, setView] = useState({ width: 0, content: 0, x: 0 });
  const columnWidth = columnWidthFor(view.width);
  const more = columnsToRight(view.x, view.width, view.content, columnWidth);
  const [hover, setHover] = useState<string | null>(null);
  // Keyboard: J / K walk the cards column by column, O opens the one they rest on. (Arrow keys and
  // Enter are left out: Paseo would hand them to the board while you type in a field.)
  const [focusedId, setFocusedId] = useState<string | null>(null);
  const order = columns.flatMap((column) => column.issues.map((issue) => issue.id));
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
            borderRadius: 8,
            padding: 4,
            backgroundColor: hover === column.category ? colors.surface2 : "transparent",
          }}
        >
          <View style={{ flexDirection: "row", alignItems: "center", gap: 6, height: 28, marginBottom: 6, paddingHorizontal: 2 }}>
            <StatusIcon theme={theme} category={column.category} />
            <Text style={{ color: colors.foreground, fontWeight: "600", fontSize: 13 }}>{COLUMN_LABELS[column.category]}</Text>
            <Text style={{ color: colors.foregroundMuted, fontSize: 13 }}>{column.issues.length}</Text>
            <View style={{ flex: 1 }} />
            {onCreateInColumn && (
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={`New ticket in ${COLUMN_LABELS[column.category]}`}
                onPress={() => onCreateInColumn(column.category)}
                hitSlop={6}
                style={({ pressed }) => ({ padding: 4, borderRadius: 6, backgroundColor: pressed ? colors.surface2 : "transparent" })}
              >
                <Icon name="Plus" size={15} color={colors.foregroundMuted} />
              </Pressable>
            )}
          </View>
          {column.issues.length === 0 && <EmptyColumn theme={theme} />}
          {column.issues.map((issue) =>
            onMoveToColumn ? (
              <DraggableCard
                key={issue.id}
                theme={theme}
                issue={issue}
                focused={issue.id === focusedId}
                onPress={() => onOpenIssue(issue.id)}
                measureColumns={measureColumns}
                onHover={setHover}
                onDrop={(category) => {
                  setHover(null);
                  if (category && category !== issue.statusCategory) onMoveToColumn(issue, category);
                }}
              />
            ) : (
              <Card key={issue.id} theme={theme} issue={issue} focused={issue.id === focusedId} onPress={() => onOpenIssue(issue.id)} />
            ),
          )}
        </View>
      ))}
    </HostScrollView>
    {more > 0 && <EdgeFade color={colors.surface0} />}
    </View>
  );
}
