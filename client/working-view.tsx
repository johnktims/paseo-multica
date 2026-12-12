import { countRender } from "./perf";
import { usePullRefresh } from "./pull-refresh";
import type { PluginTheme } from "@getpaseo/plugin";
import { Pressable, RefreshControl, ScrollView, Text, View } from "react-native";
import { ListSkeleton } from "./skeleton";
import { rememberTicketHint } from "./ticket-hint";
import { HostDownBanner, ListEmpty, ListError, StaleRow } from "./list-state";
import { ActivityBadge } from "./activity-badge";
import { offscreenSkip } from "./offscreen";
import { useProgressiveWindow } from "./progressive";
import { activityOf, isWaiting } from "./activity";
import { HostTag } from "./host-tag";
import { useShownHosts } from "./hosts";
import type { TicketRef } from "./inbox-data";
import { timeAgo } from "./format";
import { StatusIcon } from "./status-icon";
import { useWorking } from "./working";
import { font, iconSize, space, weight } from "./tokens";
import { paletteOf } from "./palette";
import { useFabInset, useOpenChat } from "./chat-panel";
import { useChatLists } from "./chat-data";
import { Icon } from "@getpaseo/plugin/client/ui";
import { ScreenBar } from "./screen-bar";

// Off screen the browser skips drawing a row and its shimmer (client/offscreen.ts).
const ROW_SKIP = offscreenSkip(56);

// Tickets an agent is queued or running on, across the shown hosts, newest activity first; tickets
// an agent is waiting on you for come first, under a "Waiting on you" heading (issue #96).
export function WorkingView({ theme, compact, onOpen }: { theme: PluginTheme; compact: boolean; onOpen(ticket: TicketRef): void }) {
  countRender("WorkingView");
  const colors = paletteOf(theme);
  const hosts = useShownHosts();
  const working = useWorking(hosts.shown);
  // Dozens of tickets draw the top of the list first and the rest while idle (client/progressive.ts);
  // the window starts at the top, so a row's index is its place in the whole list.
  const shown = useProgressiveWindow(
    working.tickets.map(({ hostId, connection, item }) => `${hostId}/${connection ?? ""}:${item.id}`),
    "start",
    "working",
  );
  // Chats whose agent is replying (issue #157): a chat turn is agent work too, shown under the
  // tickets and opened in the chat panel or sheet. The chat button's own lists, so no extra request.
  const chatLists = useChatLists(hosts.shown);
  const replying = chatLists.rows.filter((row) => row.chat.replying && !row.chat.archived);
  const openChat = useOpenChat();
  const pull = usePullRefresh(working.refetch);
  const fabInset = useFabInset();
  return (
    <View style={{ flex: 1, backgroundColor: colors.page }}>
    {compact ? null : <ScreenBar theme={theme} title="Working" />}
    <ScrollView
      style={{ flex: 1, backgroundColor: colors.page }}
      contentContainerStyle={{ paddingBottom: Math.max(space[6], fabInset) }}
      refreshControl={<RefreshControl refreshing={pull.refreshing} onRefresh={pull.onRefresh} tintColor={colors.textMuted} />}
    >
      <HostDownBanner theme={theme} onRetry={() => void working.refetch()} />
      {working.errors.filter((error) => !hosts.isStale(error.hostId)).map((error) => (
        <ListError key={error.hostId} theme={theme} where={hosts.multi ? hosts.label(error.hostId) : null} host={hosts.label(error.hostId)} message={error.message} onRetry={working.refetch} />
      ))}
      {working.loading && working.tickets.length === 0 && <ListSkeleton theme={theme} />}
      {!working.loading && working.tickets.length === 0 && replying.length === 0 && working.errors.length < Math.max(1, hosts.shown.length) && (
        <ListEmpty theme={theme} title="No agent is working" hint="Tickets show here while an agent is queued or running on them." />
      )}
      {working.tickets.slice(shown.first, shown.last + 1).map(({ hostId, connection, item }, index) => {
        const updated = item.updatedAt ?? item.lastActivityAt;
        const waiting = isWaiting(item);
        // The waiting group's heading, and a plain "Working" one after it when both are present.
        const heading = index === 0 && waiting ? "Waiting on you" : !waiting && index > 0 && isWaiting(working.tickets[index - 1]!.item) ? "Working" : null;
        return (
          <View key={`${hostId}/${connection ?? ""}:${item.id}`} style={ROW_SKIP}>
          {heading ? (
            <Text accessibilityRole="header" style={{ color: waiting ? colors.warningText : colors.textMuted, ...font.caption, fontWeight: weight.medium, paddingHorizontal: compact ? space[3] : space[4], paddingTop: space[3], paddingBottom: space[1] }}>
              {heading}
            </Text>
          ) : null}
          <StaleRow stale={hosts.isStale(hostId)}>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={`${item.identifier}: ${item.title}`}
            onPress={() => (rememberTicketHint(item.id, { identifier: item.identifier, title: item.title }), onOpen({ hostId, connection, issueId: item.id, identifier: item.identifier, title: item.title }))}
            style={{ gap: space[0.5], paddingHorizontal: compact ? space[3] : space[4], paddingVertical: space[2], borderBottomWidth: 1, borderBottomColor: colors.divider }}
          >
            <View style={{ flexDirection: "row", alignItems: "center", gap: space[2] }}>
              <StatusIcon theme={theme} category={item.statusCategory} label={item.statusName} />
              <Text numberOfLines={1} style={{ flex: 1, color: colors.text, ...font.body }}>
                {item.title}
              </Text>
              <ActivityBadge theme={theme} activity={activityOf(item)} />
            </View>
            <View style={{ flexDirection: "row", alignItems: "center", gap: space[2] }}>
              <Text style={{ color: colors.textMuted, ...font.caption }}>{item.identifier}</Text>
              {item.projectName ? (
                <Text numberOfLines={1} style={{ flexShrink: 1, color: colors.textMuted, ...font.caption }}>
                  {item.projectName}
                </Text>
              ) : null}
              <View style={{ flex: 1 }} />
              {hosts.multi ? <HostTag theme={theme} label={hosts.label(hostId)} hostId={hostId} /> : null}
              {updated ? <Text style={{ color: colors.textMuted, ...font.caption }}>{timeAgo(updated)}</Text> : null}
            </View>
          </Pressable>
          </StaleRow>
          </View>
        );
      })}
      {replying.length ? (
        <Text accessibilityRole="header" style={{ color: colors.textMuted, ...font.caption, fontWeight: weight.medium, paddingHorizontal: compact ? space[3] : space[4], paddingTop: space[3], paddingBottom: space[1] }}>
          Chats
        </Text>
      ) : null}
      {replying.map(({ hostId, connection, chat }) => (
        <StaleRow key={`${hostId}/${connection ?? ""}:chat:${chat.id}`} stale={hosts.isStale(hostId)}>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={`Chat: ${chat.title}, ${chat.agentName} is replying`}
            onPress={() => openChat({ hostId, connection }, chat.id)}
            style={{ gap: space[0.5], paddingHorizontal: compact ? space[3] : space[4], paddingVertical: space[2], borderBottomWidth: 1, borderBottomColor: colors.divider }}
          >
            <View style={{ flexDirection: "row", alignItems: "center", gap: space[2] }}>
              <Icon name="MessageCircle" size={iconSize.sm} color={colors.textMuted} />
              <Text numberOfLines={1} style={{ flex: 1, color: colors.text, ...font.body }}>
                {chat.title}
              </Text>
              <ActivityBadge theme={theme} activity={{ state: "running", agentName: chat.agentName }} />
            </View>
            <View style={{ flexDirection: "row", alignItems: "center", gap: space[2] }}>
              <Text numberOfLines={1} style={{ flexShrink: 1, color: colors.textMuted, ...font.caption }}>{`Chat with ${chat.agentName}`}</Text>
              <View style={{ flex: 1 }} />
              {hosts.multi ? <HostTag theme={theme} label={hosts.label(hostId)} hostId={hostId} /> : null}
              <Text style={{ color: colors.textMuted, ...font.caption }}>{timeAgo(chat.updatedAt)}</Text>
            </View>
          </Pressable>
        </StaleRow>
      ))}
    </ScrollView>
    </View>
  );
}
