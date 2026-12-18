import type { PluginTheme } from "@getpaseo/plugin";
import { Icon } from "@getpaseo/plugin/client/ui";
import { Pressable, ScrollView, Text, View } from "react-native";
import type { RefObject } from "react";
import type { RecentTicket } from "../shared/contracts";
import { HostDownBanner, ListError } from "./list-state";
import { sameActiveTicket } from "./active-tickets-model";
import { useShownHosts } from "./hosts";
import { addPriority, removePriority, usePriorityTickets } from "./priority-tickets";
import { parseSourceKey, sourceKey } from "./source-key";
import { paletteOf } from "./palette";
import { font, heights, iconSize, space, weight } from "./tokens";
import { useWorking } from "./working";
import { PriorityHandle, type PriorityDrop } from "./priority-drag";
import { activityOf } from "./activity";
import { ActivityBadge } from "./activity-badge";

export function PriorityDrawer({ theme, zone, dragging, onOpen }: { theme: PluginTheme; zone: RefObject<View | null>; dragging: boolean; onOpen(ticket: RecentTicket): void }) {
  const { values: { tickets } } = usePriorityTickets();
  const colors = paletteOf(theme);
  const hosts = useShownHosts();
  return (
    <View ref={zone} collapsable={false} testID="priority-drop-zone" style={{ maxHeight: 148, backgroundColor: dragging ? colors.selected : colors.surface, borderBottomWidth: 1, borderBottomColor: colors.divider }}>
      {/* Empty, the hint shares the heading's line (SWE-1677): the Inbox below gets the height. */}
      <View style={{ flexDirection: "row", alignItems: "baseline", gap: space[2], paddingHorizontal: space[3], paddingVertical: space[1.5] }}>
        <Text accessibilityRole="header" style={{ color: colors.text, ...font.label, fontWeight: weight.semibold }}>Priority · {tickets.length}</Text>
        {tickets.length ? null : (
          <Text numberOfLines={1} style={{ flex: 1, ...font.caption, color: colors.textMuted }}>
            {dragging ? "Drop to add" : "Drag a row here, or use its actions"}
          </Text>
        )}
      </View>
      {tickets.length ? (
        <ScrollView keyboardShouldPersistTaps="handled" nestedScrollEnabled>
          {tickets.map((ticket) => (
            <View key={JSON.stringify([ticket.source, ticket.issueId])} style={{ flexDirection: "row", alignItems: "center" }}>
              <Pressable accessibilityRole="button" accessibilityLabel={`Priority ${ticket.identifier}: ${ticket.title}, ${hosts.label(parseSourceKey(ticket.source).hostId)}`}
                onPress={() => onOpen(ticket)} style={{ flex: 1, minHeight: heights.tap, justifyContent: "center", paddingHorizontal: space[3] }}>
                <Text numberOfLines={1} style={{ ...font.body, color: colors.text }}>{ticket.title}</Text>
                <Text numberOfLines={1} style={{ ...font.caption, color: colors.textMuted }}>{ticket.identifier} · {hosts.label(parseSourceKey(ticket.source).hostId)}</Text>
              </Pressable>
              <Pressable accessibilityRole="button" accessibilityLabel={`Remove ${ticket.identifier} from Priority`} onPress={() => removePriority(ticket)}
                style={{ width: heights.tap, height: heights.tap, alignItems: "center", justifyContent: "center" }}>
                <Icon name="X" size={iconSize.sm} color={colors.textMuted} />
              </Pressable>
            </View>
          ))}
        </ScrollView>
      ) : null}
    </View>
  );
}

export function RunningDrawer({ theme, drop, onOpen }: { theme: PluginTheme; drop: PriorityDrop; onOpen(ticket: RecentTicket): void }) {
  const hosts = useShownHosts();
  const colors = paletteOf(theme);
  const working = useWorking(hosts.shown);
  const { values: { tickets } } = usePriorityTickets();
  const running = working.tickets.filter(({ hostId, connection, item }) =>
    activityOf(item)?.state === "running" &&
    !tickets.some((ticket) => sameActiveTicket(ticket, { source: sourceKey({ hostId, connection }), issueId: item.id })),
  );
  return (
    <ScrollView style={{ flex: 1, backgroundColor: colors.page }} keyboardShouldPersistTaps="handled">
      <HostDownBanner theme={theme} onRetry={() => void working.refetch()} />
      {working.errors.filter(({ hostId }) => !hosts.isStale(hostId)).map(({ hostId, message }) =>
        <ListError key={hostId} theme={theme} where={hosts.multi ? hosts.label(hostId) : null} host={hosts.label(hostId)} message={message} onRetry={working.refetch} />
      )}
      {!running.length && (
        <Text style={{ ...font.body, color: colors.textMuted, padding: space[3] }}>
          {working.loading ? "Loading running tickets…" : working.errors.length ? "Running tickets are unavailable." : "No running tickets outside Priority."}
        </Text>
      )}
      {running.map(({ hostId, connection, item }) => {
        const source = { hostId, connection };
        const ticket = { source: sourceKey(source), issueId: item.id, identifier: item.identifier, title: item.title, at: item.lastActivityAt ?? "" };
        return (
          <View key={JSON.stringify([ticket.source, ticket.issueId])} style={{ flexDirection: "row", alignItems: "center", borderBottomWidth: 1, borderBottomColor: colors.divider }}>
            <Pressable accessibilityRole="button" accessibilityLabel={`Running ${ticket.identifier}: ${ticket.title}`}
              onPress={() => onOpen(ticket)} style={{ flex: 1, minHeight: heights.tap, justifyContent: "center", paddingHorizontal: space[3], paddingVertical: space[1] }}>
              <Text numberOfLines={1} style={{ ...font.body, color: colors.text }}>{ticket.title}</Text>
              <View style={{ flexDirection: "row", alignItems: "center", gap: space[1.5] }}>
                <ActivityBadge theme={theme} activity={activityOf(item)} compact />
                <Text numberOfLines={1} style={{ ...font.caption, color: colors.textMuted, flex: 1 }}>{ticket.identifier} · {hosts.label(hostId)}</Text>
              </View>
            </Pressable>
            <PriorityHandle theme={theme} title={ticket.title} add={() => addPriority(source, ticket)} drop={drop} />
          </View>
        );
      })}
    </ScrollView>
  );
}
