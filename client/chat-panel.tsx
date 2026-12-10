// The chat side panel's hooks into other screens (issue #100): its width, and the ticket header's
// button that shows or hides it. Kept apart from chat-view.tsx so the ticket page needn't import
// the chat itself.
import type { PluginTheme } from "@getpaseo/plugin";
import { Icon } from "@getpaseo/plugin/client/ui";
import { createContext, useContext } from "react";
import { Pressable } from "react-native";

// The side panel's width on wide layouts: wider than the ticket's properties (300).
export const CHAT_PANEL_WIDTH = 400;

// What the ticket header's Chat button and the keys reach: the Multica screen's panel.
export interface ChatPanelControl {
  open: boolean;
  toggle(): void;
}

export const ChatPanelContext = createContext<ChatPanelControl | null>(null);

// The ticket header's Chat button (wide layouts, inside a Multica screen that has the panel).
export function ChatToggleButton({ theme }: { theme: PluginTheme }) {
  const control = useContext(ChatPanelContext);
  if (!control) return null;
  const { colors } = theme;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={control.open ? "Hide chat" : "Show chat"}
      accessibilityState={{ selected: control.open }}
      onPress={control.toggle}
      hitSlop={6}
      style={({ pressed }) => ({ padding: 6, borderRadius: 6, backgroundColor: pressed || control.open ? colors.surface2 : "transparent" })}
    >
      <Icon name="MessageCircle" size={16} color={colors.foregroundMuted} />
    </Pressable>
  );
}

