import type { PluginTheme } from "@getpaseo/plugin";
import { Loading } from "@getpaseo/plugin/client/ui";
import { Pressable, RefreshControl, ScrollView, Text, View } from "react-native";
import { ActivityBadge } from "./activity-badge";
import { activityOf } from "./activity";
import { HostTag } from "./host-tag";
import { useShownHosts } from "./hosts";
import type { TicketRef } from "./inbox-data";
import { relativeTime } from "./inbox-list";
import { StatusIcon } from "./status-icon";
import { useWorking } from "./working";

// Tickets an agent is queued or running on, across the shown hosts, newest activity first.
export function WorkingView({ theme, compact, onOpen }: { theme: PluginTheme; compact: boolean; onOpen(ticket: TicketRef): void }) {
  const { colors } = theme;
  const hosts = useShownHosts();
  const working = useWorking(hosts.shown);
  return (
    <ScrollView
      style={{ flex: 1, backgroundColor: colors.surface0 }}
      contentContainerStyle={{ paddingBottom: 24 }}
      refreshControl={<RefreshControl refreshing={working.refreshing} onRefresh={working.refetch} tintColor={colors.foregroundMuted} />}
    >
      {working.errors.map((error) => (
        <Text key={error.hostId} style={{ color: colors.statusDanger, padding: 12 }}>
          {hosts.multi ? `${hosts.label(error.hostId)}: ` : ""}
          {error.message}
        </Text>
      ))}
      {working.loading && working.tickets.length === 0 && <Loading />}
      {!working.loading && working.tickets.length === 0 && (
        <View style={{ alignItems: "center", gap: 6, paddingVertical: 48, paddingHorizontal: 24 }}>
          <Text style={{ color: colors.foreground, fontSize: 16, fontWeight: "600" }}>No agent is working</Text>
          <Text style={{ color: colors.foregroundMuted, textAlign: "center" }}>Tickets show here while an agent is queued or running on them.</Text>
        </View>
      )}
      {working.tickets.map(({ hostId, connection, item }) => {
        const updated = item.updatedAt ?? item.lastActivityAt;
        return (
          <Pressable
            key={`${hostId}/${connection ?? ""}:${item.id}`}
            accessibilityRole="button"
            accessibilityLabel={`${item.identifier}: ${item.title}`}
            onPress={() => onOpen({ hostId, connection, issueId: item.id })}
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
              {hosts.multi ? <HostTag theme={theme} label={hosts.label(hostId)} /> : null}
              {updated ? <Text style={{ color: colors.foregroundMuted, fontSize: 12 }}>{relativeTime(updated)}</Text> : null}
            </View>
          </Pressable>
        );
      })}
    </ScrollView>
  );
}
