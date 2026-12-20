import { PrChips, usePrsFor } from "./pr-list";
import { countRender } from "./perf";
import type { PluginTheme } from "@getpaseo/plugin";
import { Icon } from "@getpaseo/plugin/client/ui";
import { memo, useEffect, useRef, useState } from "react";
import { Animated, PanResponder, Platform, Pressable, Text, View } from "react-native";
import { ActivityBadge } from "./activity-badge";
import { isHorizontalDrag, rowPressHandlers, sameRow, settleSwipe, SWIPE_REVEAL, swipeOffset, type InboxRow } from "./inbox-list";
import { HostTag } from "./host-tag";
import { StatusIcon } from "./status-icon";
import { Avatar } from "./avatar";
import { duration } from "./motion";
import { isHovered, timing, useReducedMotion, useWebHover } from "./motion-views";
import { avatarSize, font, iconSize, radii, space, weight } from "./tokens";
import { paletteOf } from "./palette";

interface InboxRowViewProps {
  theme: PluginTheme;
  row: InboxRow;
  selected: boolean;
  swipeable: boolean;
  swipeOpen: boolean;
  onSwipeOpen(open: boolean): void;
  focusRef?(node: View | null): void;
  onFocus?(): void;
  onBlur?(): void;
  onOpen(): void;
  onMenu(): void;
  onArchive(): void;
  // In a merged list: the row's host.
  hostTag?: string | null;
  // Which host the tag names, for its colour.
  hostTagId?: string;
  // Compact (a phone, or Paseo's sidebar): the list puts the row's one Actions target beside it (SWE-1677),
  // the source goes ahead of the preview, and the actor is named after the reason.
  compact?: boolean;
}

function InboxRowBody({ theme, row, selected, swipeable, swipeOpen, onSwipeOpen, onOpen, onMenu, onArchive, hostTag, hostTagId, focusRef, onFocus, onBlur, compact = false }: InboxRowViewProps) {
  countRender("InboxRow");
  const colors = paletteOf(theme);
  const x = useRef(new Animated.Value(0)).current;
  const reduced = useReducedMotion();
  const hover = useWebHover();
  const at = useRef(0);
  const start = useRef(0);
  const direction = useRef(-1);
  const [side, setSide] = useState<"left" | "right">("right");
  // On the web a drag still ends in a click on the row; it must not count as a tap.
  const swiped = useRef(false);
  const latest = useRef({ onSwipeOpen });
  latest.current = { onSwipeOpen };

  useEffect(() => {
    const id = x.addListener(({ value }) => (at.current = value));
    return () => x.removeListener(id);
  }, [x]);

  function rest(target: number) {
    // The row follows the finger in JavaScript (PanResponder), so it settles without the native driver.
    timing(x, target, duration.slideIn, "emphasised", reduced, false).start();
  }

  useEffect(() => {
    if (!swipeOpen && at.current !== 0) rest(0);
  }, [swipeOpen]);

  const pan = useRef(
    PanResponder.create({
      onMoveShouldSetPanResponderCapture: (_event, gesture) => {
        if (!isHorizontalDrag(gesture.dx, gesture.dy, gesture.moveX - gesture.dx)) return false;
        direction.current = Math.sign(at.current || gesture.dx);
        return true;
      },
      onPanResponderGrant: () => {
        x.stopAnimation();
        start.current = at.current;
        setSide(direction.current > 0 ? "left" : "right");
      },
      onPanResponderMove: (_event, gesture) => x.setValue(swipeOffset(start.current, direction.current * Math.max(-Math.abs(start.current), direction.current * gesture.dx))),
      onPanResponderRelease: (_event, gesture) => {
        swiped.current = true;
        setTimeout(() => (swiped.current = false), 300);
        const target = settleSwipe(swipeOffset(start.current, gesture.dx), gesture.vx, direction.current);
        rest(target);
        latest.current.onSwipeOpen(target !== 0);
      },
      // Once the row has the swipe it keeps it: the sidebar's panel swipe never takes it over.
      onPanResponderTerminationRequest: () => false,
      onPanResponderTerminate: () => rest(start.current),
    }),
  ).current;

  const titleColor = row.unread ? colors.text : colors.textMuted;
  const details = rowDetails(row, hostTag);
  const detailsId = `inbox-row-details-${`${hostTagId ?? "host"}-${row.issueId}`.replace(/[^A-Za-z0-9_-]/g, "_")}`;
  return (
    // Compact: the list draws the divider under the row and its Actions target together.
    <View style={{ borderBottomWidth: compact ? 0 : 1, borderBottomColor: colors.divider, overflow: "hidden", backgroundColor: colors.page }}>
      {swipeable && (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={`Archive ${row.title}`}
          onPress={onArchive}
          accessible={swipeOpen}
          accessibilityElementsHidden={!swipeOpen}
          importantForAccessibility={swipeOpen ? "auto" : "no-hide-descendants"}
          aria-hidden={!swipeOpen}
          style={{ position: "absolute", [side]: 0, top: 0, bottom: 0, width: SWIPE_REVEAL, alignItems: "center", justifyContent: "center", backgroundColor: colors.danger }}
        >
          <Text style={{ ...font.body, color: colors.onDanger, fontWeight: weight.semibold }}>Archive</Text>
        </Pressable>
      )}
      {Platform.OS === "web" ? <Text nativeID={detailsId} style={{ ...font.caption, display: "none" }}>{details}</Text> : null}
      <Animated.View
        {...(swipeable ? pan.panHandlers : {})}
        style={{ transform: [{ translateX: x }], backgroundColor: selected ? colors.selected : colors.page, flexDirection: "row", alignItems: "flex-start", paddingLeft: space[3], paddingRight: space[1] }}
      >
        <Pressable
          accessibilityRole="button"
          ref={focusRef}
          onFocus={onFocus}
          onBlur={onBlur}
          accessibilityLabel={`${row.title}, ${row.unread ? "unread" : "read"}`}
          // The rest of what the row says, read after its name: key, reason, who, where (SWE-1677). A
          // phone reads the hint; the web build drops it, so there the row is described by a hidden
          // element instead. The label keeps ending ", unread" / ", read".
          accessibilityHint={details}
          {...(Platform.OS === "web" ? { "aria-describedby": detailsId } : {})}
          accessibilityState={{ selected }}
          accessibilityActions={swipeable ? [{ name: "archive", label: "Archive notification" }] : undefined}
          onAccessibilityAction={({ nativeEvent }) => { if (swipeable && nativeEvent.actionName === "archive") onArchive(); }}
          // react-native-web drops aria-selected on a button; the browser checks find the open row by this.
          testID={selected ? "inbox-row-selected" : undefined}
          {...rowPressHandlers({ swiped: () => swiped.current, swipeOpen, onOpen, onMenu, onSwipeOpen })}
          style={(state) => ({ flex: 1, flexDirection: "row", alignItems: "center", gap: space[2.5], paddingVertical: space[2], marginLeft: -space[3], paddingLeft: space[3], backgroundColor: !selected && isHovered(state) ? colors.hover : "transparent", ...hover })}
        >
          <Avatar theme={theme} name={row.actorName} emoji={row.emoji} size={avatarSize.lg} />
          <View style={{ flex: 1, gap: space[0.5] }}>
            <View style={{ flexDirection: "row", alignItems: "center", gap: space[1.5] }}>
              {row.unread && <View style={{ width: 6, height: 6, borderRadius: radii.xs, backgroundColor: colors.unread }} />}
              <Text numberOfLines={1} style={{ flex: 1, color: titleColor, ...font.body, fontWeight: row.unread ? weight.medium : weight.regular }}>
                {row.title}
              </Text>
              <Text style={{ color: colors.textFaint, ...font.caption }}>{row.age}</Text>
            </View>
            <View style={{ flexDirection: "row", alignItems: "center", gap: compact ? space[1.5] : space[2] }}>
              <ActivityBadge theme={theme} activity={row.activity} compact />
              {hostTag && compact ? <HostTag theme={theme} label={hostTag} hostId={hostTagId} maxWidth={84} /> : null}
              <Text numberOfLines={1} style={{ flex: 1, color: colors.textMuted, ...font.caption }}>
                {row.reason && <Text accessibilityLabel={`Reason: ${row.reason}`} style={{ color: colors.text, fontWeight: weight.semibold }}>{row.reason}{row.preview === row.reason && !(compact && row.actorName) ? "" : " · "}</Text>}
                {compact && row.actorName ? <Text style={{ color: colors.text }}>{row.actorName}{row.preview === row.reason ? "" : " · "}</Text> : null}
                {row.preview !== row.reason && row.preview}
              </Text>
              {!compact && <PrChips theme={theme} issueId={row.issueId} max={1} />}
              {hostTag && !compact ? <HostTag theme={theme} label={hostTag} hostId={hostTagId} /> : null}
              {row.status && <StatusIcon theme={theme} category={row.status.category} label={row.status.name} size={iconSize.xs} />}
            </View>
            {compact && <CompactPrs theme={theme} issueId={row.issueId} />}
          </View>
        </Pressable>
        {!compact && (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={`Actions for ${row.title}`}
          onPress={onMenu}
          style={{ padding: space[1.5], borderRadius: radii.md, marginTop: space[2] }}
        >
          <Icon name="Ellipsis" size={iconSize.md} color={colors.textMuted} />
        </Pressable>
        )}
      </Animated.View>
    </View>
  );
}

// "LUM-1, Asked you, from Builder, on Laptop": what a screen reader hears after the row's name.
export function rowDetails(row: Pick<InboxRow, "identifier" | "reason" | "actorName"> & { connection?: string | null }, hostTag?: string | null): string {
  return [
    row.identifier,
    row.reason,
    row.actorName ? `from ${row.actorName}` : null,
    hostTag ? `on ${hostTag}${row.connection ? ` · ${row.connection}` : ""}` : row.connection ? `on ${row.connection}` : null,
  ].filter(Boolean).join(", ");
}

// Rendered again only when what it draws changed: the list re-renders on every live update and filter
// change, and rebuilds every row object on a refetch (follow-up to #138). The handlers must be stable
// per row (inbox-list-view.tsx keeps one set per row key that reads the latest state).
export const InboxRowView = memo(
  InboxRowBody,
  (a, b) =>
    a.theme === b.theme &&
    a.selected === b.selected &&
    a.swipeable === b.swipeable &&
    a.swipeOpen === b.swipeOpen &&
    a.hostTag === b.hostTag &&
    a.hostTagId === b.hostTagId &&
    a.compact === b.compact &&
    a.focusRef === b.focusRef &&
    a.onFocus === b.onFocus &&
    a.onBlur === b.onBlur &&
    a.onOpen === b.onOpen &&
    a.onMenu === b.onMenu &&
    a.onArchive === b.onArchive &&
    a.onSwipeOpen === b.onSwipeOpen &&
    sameRow(a.row, b.row),
);

// The part that reads shared state (the PR list) is its own component, so a change there redraws it
// and not every row.
function CompactPrs({ theme, issueId }: { theme: PluginTheme; issueId: string }) {
  if (usePrsFor(issueId).length === 0) return null;
  return (
    <View style={{ flexDirection: "row" }}>
      <PrChips theme={theme} issueId={issueId} max={1} />
    </View>
  );
}
