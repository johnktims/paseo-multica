// The top row of a wide Multica screen that has no row of its own (Working, Agents, Pull requests,
// Search, the inbox with nothing selected): 44 high like the ticket's bar, the screen's title (or
// what the screen puts there) on the left and the Chat button at its right end (issue #111), so the
// button sits in the same place on every screen. Nothing on a phone: Paseo's header names the screen
// there and the chat button floats.
import type { PluginTheme } from "@getpaseo/plugin";
import type { ReactNode } from "react";
import { Text, View } from "react-native";
import { HeaderChatButton } from "./chat-panel";
import { paletteOf } from "./palette";
import { font, space, weight } from "./tokens";

export const SCREEN_BAR_HEIGHT = 44;

export function ScreenBar({ theme, title, border = true, children }: { theme: PluginTheme; title?: string; border?: boolean; children?: ReactNode }) {
  const colors = paletteOf(theme);
  return (
    <View
      style={{
        flexDirection: "row",
        alignItems: "center",
        gap: space[2],
        minHeight: SCREEN_BAR_HEIGHT,
        paddingHorizontal: space[4],
        borderBottomWidth: border ? 1 : 0,
        borderBottomColor: colors.divider,
        backgroundColor: colors.page,
        zIndex: 20,
      }}
    >
      {children ?? (
        <Text accessibilityRole="header" numberOfLines={1} style={{ flex: 1, color: colors.text, ...font.label, fontWeight: weight.semibold }}>
          {title ?? ""}
        </Text>
      )}
      <HeaderChatButton theme={theme} />
    </View>
  );
}
