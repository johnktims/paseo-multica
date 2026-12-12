// A notification on no ticket (issue #157): Multica's "Quick create failed" has `issue_id: null`, and
// the inbox once dropped it, so a failed Quick Create went unnoticed. Its row opens this: who it is
// from, when, its title and text, with Archive and Mark unread (Multica can't snooze it). Wide layouts
// show it in the inbox's pane; a phone in a sheet.
import type { PluginTheme } from "@getpaseo/plugin";
import { useEffect, type ReactNode } from "react";
import { Pressable, ScrollView, Text, View } from "react-native";
import { Avatar } from "./avatar";
import type { HostRow } from "./inbox-list";
import { Modal } from "./modal";
import { paletteOf } from "./palette";
import { ScreenBar } from "./screen-bar";
import { font, heights, radii, space, weight } from "./tokens";

// What the detail says beyond the notification's own text, by its kind.
export function noticeHint(kind: string): string {
  if (kind === "quick_create_failed") return "Quick create didn't make a ticket. Fix what the message says, then try New issue again.";
  return "This notification isn't about a ticket.";
}

interface NoticeProps {
  theme: PluginTheme;
  row: HostRow;
  onArchive(): void;
  onUnread(): void;
  // Marks it read once it is shown.
  onRead(): void;
}

function NoticeBody({ theme, row, onArchive, onUnread, onRead, compact }: NoticeProps & { compact: boolean }) {
  const colors = paletteOf(theme);
  useEffect(() => {
    if (row.unread) onRead();
  }, [row.key]);
  const button = (label: string, accessibilityLabel: string, onPress: () => void, primary = false) => (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel}
      onPress={onPress}
      hitSlop={8}
      style={({ pressed }) => ({ height: compact ? heights.tap : heights.button, justifyContent: "center", paddingHorizontal: space[3], borderRadius: radii.md, borderWidth: primary ? 0 : 1, borderColor: colors.border, backgroundColor: primary ? (pressed ? colors.pressed : colors.primary) : pressed ? colors.pressed : colors.surface })}
    >
      <Text style={{ color: primary ? colors.primaryText : colors.text, ...font.label, fontWeight: weight.medium }}>{label}</Text>
    </Pressable>
  );
  return (
    <View style={{ gap: space[3] }}>
      <View style={{ flexDirection: "row", alignItems: "center", gap: space[2] }}>
        <Avatar theme={theme} name={row.actorName} emoji={row.emoji} size={24} />
        <Text numberOfLines={1} style={{ flex: 1, color: colors.textMuted, ...font.label }}>{`${row.actorName} · ${row.age}`}</Text>
      </View>
      {compact ? null : (
        <Text accessibilityRole="header" style={{ color: colors.text, ...font.title, fontWeight: weight.semibold }}>
          {row.title}
        </Text>
      )}
      <Text selectable style={{ color: colors.text, ...font.prose }}>
        {row.preview}
      </Text>
      <Text style={{ color: colors.textMuted, ...font.caption }}>{noticeHint(row.kind)}</Text>
      <View style={{ flexDirection: "row", gap: space[2] }}>
        {button("Archive", "Archive this notification", onArchive, true)}
        {button("Mark unread", "Mark this notification unread", onUnread)}
      </View>
    </View>
  );
}

// Wide: the inbox's right-hand pane.
// `footer`: the Undo row of a ticket just archived or snoozed, whose next row this notice was.
export function NoticePane({ footer, ...props }: NoticeProps & { onBack?: () => void; footer?: ReactNode }) {
  const colors = paletteOf(props.theme);
  return (
    <View style={{ flex: 1, backgroundColor: colors.page }}>
      <ScreenBar theme={props.theme}>
        {props.onBack ? (
          <Pressable accessibilityRole="button" accessibilityLabel="Back to the inbox" onPress={props.onBack} hitSlop={8} style={{ paddingHorizontal: space[1.5], height: heights.button, justifyContent: "center", borderRadius: radii.md }}>
            <Text style={{ color: colors.textMuted, ...font.label }}>‹ Inbox</Text>
          </Pressable>
        ) : null}
        <Text numberOfLines={1} style={{ flex: 1, color: colors.textMuted, ...font.label }}>
          Notification
        </Text>
      </ScreenBar>
      <ScrollView style={{ flex: 1 }} contentContainerStyle={{ padding: space[8], maxWidth: 756, gap: space[3] }}>
        <NoticeBody {...props} compact={false} />
      </ScrollView>
      {footer}
    </View>
  );
}

// A phone: a sheet over the inbox.
export function NoticeSheet({ open, onClose, ...props }: Omit<NoticeProps, "row"> & { row: HostRow | null; open: boolean; onClose(): void }) {
  return (
    <Modal title={props.row?.title ?? "Notification"} open={open && Boolean(props.row)} onOpenChange={(next) => !next && onClose()}>
      <Modal.Content>{props.row ? <NoticeBody {...props} row={props.row} compact /> : null}</Modal.Content>
    </Modal>
  );
}
