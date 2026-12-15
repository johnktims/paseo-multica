import type { PluginTheme } from "@getpaseo/plugin";
import { Icon } from "@getpaseo/plugin/client/ui";
import { Pressable, ScrollView, Text, View } from "react-native";
import type { RecentTicket } from "../shared/contracts";
import { removeActive, useActiveTickets } from "./active-tickets";
import { useShownHosts } from "./hosts";
import { ListEmpty } from "./list-state";
import { paletteOf } from "./palette";
import { parseSourceKey } from "./source-key";
import { font, heights, iconSize, space } from "./tokens";

export function ActiveTicketsView({ theme, onOpen }: { theme: PluginTheme; onOpen(ticket: RecentTicket): void }) {
  const { values: { tickets }, ready } = useActiveTickets();
  const hosts = useShownHosts();
  const colors = paletteOf(theme);
  return (
    <ScrollView style={{ flex: 1, backgroundColor: colors.page }} keyboardShouldPersistTaps="handled">
      {ready && !tickets.length && <ListEmpty theme={theme} title="No active tickets yet" hint="Open a ticket from Search or Issues, or choose Keep in Active on any ticket." />}
      {tickets.map((ticket) => {
        const { hostId, connection } = parseSourceKey(ticket.source);
        const where = [hosts.label(hostId), connection].filter(Boolean).join(" · ");
        return (
          <View key={JSON.stringify([ticket.source, ticket.issueId])} style={{ flexDirection: "row", borderBottomColor: colors.divider, borderBottomWidth: 1 }}>
            <Pressable accessibilityRole="button" accessibilityLabel={`Active ${ticket.identifier}: ${ticket.title}, ${where}`} onPress={() => onOpen(ticket)} style={{ flex: 1, padding: space[3], minHeight: heights.tap }}>
              <Text numberOfLines={1} style={{ color: colors.text, ...font.body }}>{ticket.title}</Text>
              <Text numberOfLines={1} style={{ color: colors.textMuted, ...font.caption }}>{ticket.identifier} · {where}</Text>
            </Pressable>
            <Pressable accessibilityRole="button" accessibilityLabel={`Remove ${ticket.identifier} from Active, ${where}`} onPress={() => removeActive(ticket)} style={{ width: heights.tap, alignItems: "center", justifyContent: "center" }}>
              <Icon name="X" size={iconSize.md} color={colors.textMuted} />
            </Pressable>
          </View>
        );
      })}
    </ScrollView>
  );
}
