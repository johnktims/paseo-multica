// The note on a screen Paseo's host picker moved away from a ticket's or pull request's host
// (moved.tsx): where the record is, a button back to it, and whether an unsent comment waits there.
import type { PluginTheme } from "@getpaseo/plugin";
import { Pressable, Text, View } from "react-native";
import { HostPip } from "./host-tag";
import { useShownHosts } from "./hosts";
import { useOpener, type OpenScreen } from "./open-on";
import type { ScreenInput } from "./routing";
import { font, radii, space } from "./tokens";
import { paletteOf } from "./palette";

export function MovedNote({ theme, compact, label, recordHost, draft, openScreen, back }: { theme: PluginTheme; compact: boolean; label: string | null; recordHost: string; draft: boolean; openScreen: OpenScreen; back: ScreenInput }) {
  const colors = paletteOf(theme);
  const hosts = useShownHosts();
  const opener = useOpener(openScreen);
  const there = hosts.hostName(recordHost);
  const opens = `Open ${label ?? "it"} on ${there}`;
  return (
    <View
      accessibilityLabel="Moved to another host"
      style={{ flexDirection: compact ? "column" : "row", alignItems: compact ? "stretch" : "center", gap: space[2], paddingHorizontal: compact ? space[3] : space[4], paddingVertical: space[2], borderBottomWidth: 1, borderBottomColor: colors.divider, backgroundColor: colors.surface }}
    >
      <View style={{ flex: compact ? undefined : 1, flexDirection: "row", alignItems: "center", gap: space[2] }}>
        <HostPip color={hosts.tint(recordHost, theme)} size={8} />
        <Text style={{ flex: 1, color: colors.text, ...font.label }}>
          {`${label ?? "This ticket"} is on ${there}. The host picker switched this screen to ${hosts.hostName(hosts.screenHost)}, so it shows ${hosts.hostName(hosts.screenHost)}'s Multica.`}
          {draft ? <Text style={{ color: colors.warningText }}>{" Your unsent comment is kept there."}</Text> : null}
        </Text>
      </View>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={opens}
        onPress={() => opener.open(recordHost, back)}
        style={{ alignSelf: compact ? "flex-start" : "center", paddingHorizontal: space[3], paddingVertical: space[1.5], borderRadius: radii.md, borderWidth: 1, borderColor: hosts.tint(recordHost, theme), backgroundColor: colors.control }}
      >
        <Text style={{ color: colors.text, ...font.label }}>{opens}</Text>
      </Pressable>
    </View>
  );
}
