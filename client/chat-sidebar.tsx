// "Chat" in Paseo's sidebar (issue #105): the chat with an agent from any Paseo screen. It opens the
// Multica screen with the chat open (the side panel on wide layouts, the sheet over the navigation on
// a phone), and counts the unread replies over the hosts the navigation shows. Not there while none
// of them has chats (only local connections).
import type { PluginTheme } from "@getpaseo/plugin";
import type { PluginOpenScreenInput, PluginSidebarItemProps } from "@getpaseo/plugin/client";
import { SidebarRow } from "@getpaseo/plugin/client/ui";
import { Text, View } from "react-native";
import { ChatButton } from "./chat-panel";
import { useChatLists } from "./chat-data";
import { chatAvailability, chatButtonState } from "./chat-dock-model";
import { useShownHosts } from "./hosts";
import { ScreenRoot } from "./screen-root";
import { font, space, weight } from "./tokens";
import { paletteOf } from "./palette";

export function ChatSidebarItem(props: PluginSidebarItemProps) {
  return (
    <ScreenRoot screenHost={props.host.id}>
      <ChatRow {...props} />
    </ScreenRoot>
  );
}

function ChatRow({ theme, openScreen }: PluginSidebarItemProps) {
  const hosts = useShownHosts();
  const lists = useChatLists(hosts.shown);
  const { available } = chatAvailability({ supportedHosts: lists.supported.map((source) => source.hostId), staleHosts: hosts.down, loading: lists.loading });
  const { unread } = chatButtonState(lists.rows);
  if (!available) return null;
  return (
    <SidebarRow
      icon="MessageCircle"
      label="Chat"
      onPress={() => openScreen({ screenId: "board", params: { chat: "open", at: String(Date.now()) } })}
      trailing={unread ? <Text style={{ color: paletteOf(theme).unread, ...font.caption, fontWeight: weight.semibold, paddingRight: space[2] }}>{unread}</Text> : undefined}
    />
  );
}

// Settings → Plugins → multica: Paseo draws these tabs inside its own scrolling settings page, so a
// side panel or a floating button can't stay put there. Each tab starts with a row holding the
// same Chat button, at its right; it opens the Multica screen with the chat open.
export function SettingsChatRow({ theme, host, openScreen }: { theme: PluginTheme; host: { id: string }; openScreen(input: PluginOpenScreenInput): void }) {
  return (
    <ScreenRoot screenHost={host.id}>
      <SettingsChatButton theme={theme} openScreen={openScreen} />
    </ScreenRoot>
  );
}

function SettingsChatButton({ theme, openScreen }: { theme: PluginTheme; openScreen(input: PluginOpenScreenInput): void }) {
  const hosts = useShownHosts();
  const lists = useChatLists(hosts.shown);
  const { available } = chatAvailability({ supportedHosts: lists.supported.map((source) => source.hostId), staleHosts: hosts.down, loading: lists.loading });
  const state = chatButtonState(lists.rows);
  if (!available) return null;
  return (
    <View style={{ flexDirection: "row", justifyContent: "flex-end", alignItems: "center", gap: space[2], paddingBottom: space[1] }}>
      <Text style={{ color: paletteOf(theme).textMuted, ...font.caption }}>Chat with an agent</Text>
      <ChatButton theme={theme} variant="header" open={false} state={state} onPress={() => openScreen({ screenId: "board", params: { chat: "open", at: String(Date.now()) } })} />
    </View>
  );
}
