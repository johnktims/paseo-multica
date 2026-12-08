import { PrChips } from "./pr-list";
import type { PluginTheme } from "@getpaseo/plugin";
import { Icon } from "@getpaseo/plugin/client/ui";
import { useEffect, useRef } from "react";
import { Animated, PanResponder, Pressable, Text, View } from "react-native";
import { ActivityBadge } from "./activity-badge";
import { isHorizontalDrag, rowPressHandlers, settleSwipe, SWIPE_REVEAL, swipeOffset, type InboxRow } from "./inbox-list";
import { HostTag } from "./host-tag";
import { StatusIcon } from "./status-icon";

export function Avatar({ theme, row }: { theme: PluginTheme; row: InboxRow }) {
  const { colors } = theme;
  return (
    <View
      accessibilityElementsHidden
      style={{ width: 36, height: 36, borderRadius: 18, alignItems: "center", justifyContent: "center", backgroundColor: colors.surface2, borderWidth: 1, borderColor: colors.border }}
    >
      {row.emoji ? (
        <Text style={{ fontSize: 18 }}>{row.emoji}</Text>
      ) : (
        <Text style={{ fontSize: 13, fontWeight: "600", color: colors.foregroundMuted }}>{row.actorInitials}</Text>
      )}
    </View>
  );
}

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
}

export function InboxRowView({ theme, row, selected, swipeable, swipeOpen, onSwipeOpen, onOpen, onMenu, onArchive, hostTag }: InboxRowViewProps) {
  const { colors } = theme;
  const x = useRef(new Animated.Value(0)).current;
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
    Animated.timing(x, { toValue: target, duration: 160, useNativeDriver: false }).start();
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

  const titleColor = row.unread ? colors.foreground : colors.foregroundMuted;
  return (
    <View style={{ borderBottomWidth: 1, borderBottomColor: colors.border, overflow: "hidden", backgroundColor: colors.surface0 }}>
      {swipeable && (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={`Archive ${row.title}`}
          onPress={onArchive}
          style={{ position: "absolute", right: 0, top: 0, bottom: 0, width: SWIPE_REVEAL, alignItems: "center", justifyContent: "center", backgroundColor: colors.statusDanger }}
        >
          <Text style={{ color: colors.accentForeground, fontWeight: "600" }}>Archive</Text>
        </Pressable>
      )}
      <Animated.View
        {...(swipeable ? pan.panHandlers : {})}
        style={{ transform: [{ translateX: x }], backgroundColor: selected ? colors.surface2 : colors.surface0, flexDirection: "row", alignItems: "flex-start", paddingLeft: 12, paddingRight: 4 }}
      >
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={`${row.title}, ${row.unread ? "unread" : "read"}`}
          accessibilityState={{ selected }}
          {...rowPressHandlers({ swiped: () => swiped.current, swipeOpen, onOpen, onMenu, onSwipeOpen })}
          style={{ flex: 1, flexDirection: "row", alignItems: "center", gap: 12, paddingVertical: 10 }}
        >
          <Avatar theme={theme} row={row} />
          <View style={{ flex: 1, gap: 3 }}>
            <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
              {row.unread && <View style={{ width: 8, height: 8, borderRadius: 4, backgroundColor: colors.accent }} />}
              <Text numberOfLines={1} style={{ flex: 1, color: titleColor, fontSize: 15, fontWeight: row.unread ? "600" : "400" }}>
                {row.title}
              </Text>
              <ActivityBadge theme={theme} activity={row.activity} />
            </View>
            <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
              <Text numberOfLines={1} style={{ flex: 1, color: colors.foregroundMuted, fontSize: 13 }}>
                {row.preview}
              </Text>
              <PrChips theme={theme} issueId={row.issueId} max={1} />
              {hostTag ? <HostTag theme={theme} label={hostTag} /> : null}
              {row.status && <StatusIcon theme={theme} category={row.status.category} label={row.status.name} />}
              <Text style={{ color: colors.foregroundMuted, fontSize: 12 }}>{row.age}</Text>
            </View>
          </View>
        </Pressable>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={`Actions for ${row.title}`}
          onPress={onMenu}
          style={{ padding: 10, borderRadius: 6, marginTop: 2 }}
        >
          <Icon name="Ellipsis" size={18} color={colors.foregroundMuted} />
        </Pressable>
      </Animated.View>
    </View>
  );
}
