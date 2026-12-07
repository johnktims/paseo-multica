import type { PluginTheme } from "@getpaseo/plugin";
import { useRef, useState } from "react";
import { Animated, PanResponder, Pressable, ScrollView, Text, View } from "react-native";
import type { IssueCard } from "../shared/contracts";
import { COLUMN_LABELS, groupByCategory } from "./board";
import { Pulse } from "./pulse";

const DESKTOP_COLUMN_WIDTH = 280;
const PREFERRED_PHONE_COLUMN = "in_progress";

interface BoardViewProps {
  theme: PluginTheme;
  compact: boolean;
  issues: IssueCard[];
  showDone: boolean;
  onOpenIssue(id: string): void;
  onMoveToColumn?(issue: IssueCard, category: string): void;
}

const DRAG_START_PX = 6;

type Rect = { category: string; left: number; right: number };

function DraggableCard({
  theme,
  issue,
  onPress,
  measureColumns,
  onHover,
  onDrop,
}: {
  theme: PluginTheme;
  issue: IssueCard;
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
      onPanResponderMove: (event, gesture) => {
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
      <Card theme={theme} issue={issue} onPress={onPress} />
    </Animated.View>
  );
}

function Card({ theme, issue, onPress }: { theme: PluginTheme; issue: IssueCard; onPress(): void }) {
  const { colors } = theme;
  const customStatus = issue.statusName !== issue.statusCategory && issue.statusName !== COLUMN_LABELS[issue.statusCategory];
  const details = [
    issue.assigneeName ? `@${issue.assigneeName}` : "Unassigned",
    issue.priority !== "none" ? issue.priority : null,
    customStatus ? issue.statusName : null,
    issue.blockedCount > 0 ? `blocked by ${issue.blockedCount}` : null,
  ].filter(Boolean);
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`${issue.identifier}: ${issue.title}`}
      onPress={onPress}
      style={{
        padding: 10,
        marginBottom: 8,
        borderRadius: 8,
        borderWidth: 1,
        borderColor: colors.border,
        backgroundColor: colors.surface1,
        gap: 4,
      }}
    >
      <Text style={{ color: colors.foregroundMuted, fontSize: 12 }}>{issue.identifier}</Text>
      <Pulse active={issue.active === true}>
        <Text style={{ color: colors.foreground }}>{issue.title}</Text>
      </Pulse>
      <Text style={{ color: issue.blockedCount > 0 ? colors.statusWarning : colors.foregroundMuted, fontSize: 12 }}>
        {details.join(" · ")}
      </Text>
    </Pressable>
  );
}

export function BoardView({ theme, compact, issues, showDone, onOpenIssue, onMoveToColumn }: BoardViewProps) {
  const { colors } = theme;
  const columns = groupByCategory(issues, showDone);
  const [activeCategory, setActiveCategory] = useState<string | null>(null);
  const cards = (column: (typeof columns)[number]) =>
    column.issues.map((issue) => <Card key={issue.id} theme={theme} issue={issue} onPress={() => onOpenIssue(issue.id)} />);

  if (compact) {
    const active =
      columns.find((column) => column.category === activeCategory) ??
      columns.find((column) => column.category === PREFERRED_PHONE_COLUMN && column.issues.length > 0) ??
      columns.find((column) => column.issues.length > 0) ??
      columns[0];
    return (
      <View style={{ gap: 12 }}>
        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 6 }}>
          {columns.map((column) => {
            const selected = column.category === active.category;
            return (
              <Pressable
                key={column.category}
                accessibilityRole="tab"
                accessibilityState={{ selected }}
                onPress={() => setActiveCategory(column.category)}
                style={{
                  paddingHorizontal: 10,
                  paddingVertical: 6,
                  borderRadius: 999,
                  backgroundColor: selected ? colors.accent : colors.surface2,
                }}
              >
                <Text style={{ color: selected ? colors.accentForeground : colors.foreground }}>
                  {COLUMN_LABELS[column.category]} {column.issues.length}
                </Text>
              </Pressable>
            );
          })}
        </ScrollView>
        {active.issues.length === 0 ? (
          <Text style={{ color: colors.foregroundMuted }}>No issues.</Text>
        ) : (
          cards(active)
        )}
      </View>
    );
  }

  return <DesktopBoard theme={theme} columns={columns} onOpenIssue={onOpenIssue} onMoveToColumn={onMoveToColumn} />;
}

function DesktopBoard({
  theme,
  columns,
  onOpenIssue,
  onMoveToColumn,
}: {
  theme: PluginTheme;
  columns: { category: string; issues: IssueCard[] }[];
  onOpenIssue(id: string): void;
  onMoveToColumn?(issue: IssueCard, category: string): void;
}) {
  const { colors } = theme;
  const columnRefs = useRef(new Map<string, View>());
  const [hover, setHover] = useState<string | null>(null);

  function measureColumns(): Promise<Rect[]> {
    return Promise.all(
      [...columnRefs.current].map(
        ([category, view]) => new Promise<Rect>((resolve) => view.measureInWindow((x, _y, width) => resolve({ category, left: x, right: x + width }))),
      ),
    );
  }

  return (
    <ScrollView horizontal contentContainerStyle={{ gap: 12, alignItems: "flex-start" }}>
      {columns.map((column) => (
        <View
          key={column.category}
          ref={(view) => {
            if (view) columnRefs.current.set(column.category, view);
            else columnRefs.current.delete(column.category);
          }}
          style={{
            width: DESKTOP_COLUMN_WIDTH,
            minHeight: 120,
            borderRadius: 8,
            padding: 4,
            backgroundColor: hover === column.category ? colors.surface2 : "transparent",
          }}
        >
          <Text style={{ color: colors.foregroundMuted, fontWeight: "600", marginBottom: 8 }}>
            {COLUMN_LABELS[column.category]} ({column.issues.length})
          </Text>
          {column.issues.map((issue) =>
            onMoveToColumn ? (
              <DraggableCard
                key={issue.id}
                theme={theme}
                issue={issue}
                onPress={() => onOpenIssue(issue.id)}
                measureColumns={measureColumns}
                onHover={setHover}
                onDrop={(category) => {
                  setHover(null);
                  if (category && category !== issue.statusCategory) onMoveToColumn(issue, category);
                }}
              />
            ) : (
              <Card key={issue.id} theme={theme} issue={issue} onPress={() => onOpenIssue(issue.id)} />
            ),
          )}
        </View>
      ))}
    </ScrollView>
  );
}
