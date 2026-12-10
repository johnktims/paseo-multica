import { PrChips, usePrsFor } from "./pr-list";
import { countRender } from "./perf";
import type { PluginTheme } from "@getpaseo/plugin";
import { Icon } from "@getpaseo/plugin/client/ui";
import { useEffect, useRef } from "react";
import { Animated, PanResponder, Pressable, Text, View } from "react-native";
import { ActivityBadge } from "./activity-badge";
import { isHorizontalDrag, rowPressHandlers, settleSwipe, SWIPE_REVEAL, swipeOffset, type InboxRow } from "./inbox-list";
import { HostPip, HostTag } from "./host-tag";
import { useOptionalShownHosts } from "./hosts";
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
  onOpen(): void;
  onMenu(): void;
  onArchive(): void;
  // In a merged list: the row's host.
  hostTag?: string | null;
  // Which host the tag names, for its colour.
  hostTagId?: string;
  // Phone layout: no status icon or "…" button (swipe and long-press do those), a host dot for the host tag.
  compact?: boolean;
}

export function InboxRowView({ theme, row, selected, swipeable, swipeOpen, onSwipeOpen, onOpen, onMenu, onArchive, hostTag, hostTagId, compact = false }: InboxRowViewProps) {
  countRender("InboxRow");
  const colors = paletteOf(theme);
  const hosts = useOptionalShownHosts();
  const hasPrs = usePrsFor(row.issueId).length > 0;
  const hostTint = hostTagId && hosts ? hosts.tint(hostTagId, theme) : null;
  const x = useRef(new Animated.Value(0)).current;
  const reduced = useReducedMotion();
  const hover = useWebHover();
  const at = useRef(0);
  const start = useRef(0);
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
      onMoveShouldSetPanResponderCapture: (_event, gesture) => isHorizontalDrag(gesture.dx, gesture.dy),
      onPanResponderGrant: () => {
        x.stopAnimation();
        start.current = at.current;
      },
      onPanResponderMove: (_event, gesture) => x.setValue(swipeOffset(start.current, gesture.dx)),
      onPanResponderRelease: (_event, gesture) => {
        swiped.current = true;
        setTimeout(() => (swiped.current = false), 300);
        const target = settleSwipe(swipeOffset(start.current, gesture.dx), gesture.vx);
        rest(target);
        latest.current.onSwipeOpen(target !== 0);
      },
      onPanResponderTerminationRequest: () => false,
      onPanResponderTerminate: () => rest(at.current <= -SWIPE_REVEAL / 2 ? -SWIPE_REVEAL : 0),
    }),
  ).current;

  const titleColor = row.unread ? colors.text : colors.textMuted;
  return (
    <View style={{ borderBottomWidth: 1, borderBottomColor: colors.divider, overflow: "hidden", backgroundColor: colors.page }}>
      {swipeable && (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={`Archive ${row.title}`}
          onPress={onArchive}
          style={{ position: "absolute", right: 0, top: 0, bottom: 0, width: SWIPE_REVEAL, alignItems: "center", justifyContent: "center", backgroundColor: colors.danger }}
        >
          <Text style={{ ...font.body, color: colors.onDanger, fontWeight: weight.semibold }}>Archive</Text>
        </Pressable>
      )}
      <Animated.View
        {...(swipeable ? pan.panHandlers : {})}
        style={{ transform: [{ translateX: x }], backgroundColor: selected ? colors.selected : colors.page, flexDirection: "row", alignItems: "flex-start", paddingLeft: space[3], paddingRight: compact ? space[3] : space[1] }}
      >
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={`${row.title}, ${row.unread ? "unread" : "read"}`}
          accessibilityState={{ selected }}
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
            <View style={{ flexDirection: "row", alignItems: "center", gap: space[2] }}>
              <ActivityBadge theme={theme} activity={row.activity} compact />
              <Text numberOfLines={1} style={{ flex: 1, color: colors.textMuted, ...font.caption }}>
                {row.preview}
              </Text>
              {!compact && <PrChips theme={theme} issueId={row.issueId} max={1} />}
              {hostTag && !compact ? <HostTag theme={theme} label={hostTag} hostId={hostTagId} /> : null}
              {hostTag && compact ? (
                <View accessible accessibilityLabel={`On ${hostTag}`}>
                  <HostPip color={hostTint ?? colors.textMuted} size={8} />
                </View>
              ) : null}
              {row.status && <StatusIcon theme={theme} category={row.status.category} label={row.status.name} size={iconSize.xs} />}
            </View>
            {compact && hasPrs && (
              <View style={{ flexDirection: "row" }}>
                <PrChips theme={theme} issueId={row.issueId} max={1} />
              </View>
            )}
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
