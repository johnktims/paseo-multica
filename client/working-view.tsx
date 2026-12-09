import { usePullRefresh } from "./pull-refresh";
import type { PluginTheme } from "@getpaseo/plugin";
import { Pressable, RefreshControl, ScrollView, Text, View } from "react-native";
import { ListSkeleton } from "./skeleton";
import { rememberTicketHint } from "./ticket-hint";
import { HostDownBanner, ListEmpty, ListError, StaleRow } from "./list-state";
import { ActivityBadge } from "./activity-badge";
import { activityOf } from "./activity";
import { HostTag } from "./host-tag";
import { useShownHosts } from "./hosts";
import type { TicketRef } from "./inbox-data";
import { timeAgo } from "./format";
import { StatusIcon } from "./status-icon";
import { useWorking } from "./working";

// Tickets an agent is queued or running on, across the shown hosts, newest activity first.
export function WorkingView({ theme, compact, onOpen }: { theme: PluginTheme; compact: boolean; onOpen(ticket: TicketRef): void }) {
  const { colors } = theme;
  const hosts = useShownHosts();
  const working = useWorking(hosts.shown);
  const pull = usePullRefresh(working.refetch);
  return (
    <ScrollView
      style={{ flex: 1, backgroundColor: colors.surface0 }}
      contentContainerStyle={{ paddingBottom: 24 }}
      refreshControl={<RefreshControl refreshing={pull.refreshing} onRefresh={pull.onRefresh} tintColor={colors.foregroundMuted} />}
    >
      <HostDownBanner theme={theme} onRetry={() => void working.refetch()} />
      {working.errors.filter((error) => !hosts.isStale(error.hostId)).map((error) => (
        <ListError key={error.hostId} theme={theme} where={hosts.multi ? hosts.label(error.hostId) : null} host={hosts.label(error.hostId)} message={error.message} onRetry={working.refetch} />
      ))}
      {working.loading && working.tickets.length === 0 && <ListSkeleton theme={theme} />}
      {!working.loading && working.tickets.length === 0 && working.errors.length < Math.max(1, hosts.shown.length) && (
        <ListEmpty theme={theme} title="No agent is working" hint="Tickets show here while an agent is queued or running on them." />
      )}
      {working.tickets.map(({ hostId, connection, item }) => {
        const updated = item.updatedAt ?? item.lastActivityAt;
        return (
          <StaleRow key={`${hostId}/${connection ?? ""}:${item.id}`} stale={hosts.isStale(hostId)}>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={`${item.identifier}: ${item.title}`}
            onPress={() => (rememberTicketHint(item.id, { identifier: item.identifier, title: item.title }), onOpen({ hostId, connection, issueId: item.id, identifier: item.identifier, title: item.title }))}
            style={{ gap: 4, paddingHorizontal: compact ? 12 : 16, paddingVertical: 10, borderBottomWidth: 1, borderBottomColor: colors.border }}
          >
            <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
              <StatusIcon theme={theme} category={item.statusCategory} label={item.statusName} />
              <Text numberOfLines={1} style={{ flex: 1, color: colors.foreground, fontSize: 15 }}>
                {item.title}
              </Text>
              <ActivityBadge theme={theme} activity={activityOf(item)} />
            </View>
            <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
              <Text style={{ color: colors.foregroundMuted, fontSize: 12 }}>{item.identifier}</Text>
              {item.projectName ? (
                <Text numberOfLines={1} style={{ flexShrink: 1, color: colors.foregroundMuted, fontSize: 12 }}>
                  {item.projectName}
                </Text>
              ) : null}
              <View style={{ flex: 1 }} />
              {hosts.multi ? <HostTag theme={theme} label={hosts.label(hostId)} hostId={hostId} /> : null}
              {updated ? <Text style={{ color: colors.foregroundMuted, fontSize: 12 }}>{timeAgo(updated)}</Text> : null}
            </View>
          </Pressable>
          </StaleRow>
        );
      })}
    </ScrollView>
  );
}
