// The chat's hooks into the other screens (issues #100, #105): the control every Multica screen's
// chat host provides (chat-host.tsx), the button that opens it, and the clearance a screen reports
// for what it docks at the bottom, which the phone's floating button stays above. Kept apart from
// chat-view.tsx so a ticket or a pull request needn't import the chat itself.
import type { PluginTheme } from "@getpaseo/plugin";
import { Icon } from "@getpaseo/plugin/client/ui";
import { createContext, useContext, useEffect, useId, type ReactNode } from "react";
import { ActivityIndicator, Pressable, Text, View, type StyleProp, type ViewStyle } from "react-native";
import type { ChatButtonState } from "./chat-dock-model";
import { KeyHint } from "./shortcut-runtime";
import { font, radii, space, weight } from "./tokens";
import { paletteOf } from "./palette";

// The side panel's width on wide layouts: wider than the ticket's properties (300).
export const CHAT_PANEL_WIDTH = 400;
// The column at the right edge of every wide Multica screen that holds the chat button.
export const CHAT_DOCK_WIDTH = 52;

type Source = { hostId: string; connection: string | null };

// What a screen reaches through its chat host.
export interface ChatHostControl {
  // Some shown host has chats (else the button is hidden).
  available: boolean;
  // The panel (wide) or the sheet (phone) is showing.
  open: boolean;
  toggle(): void;
  openChat(options?: { startNew?: boolean }): void;
  close(): void;
  // The host of the record the screen shows in place (the board's open ticket), or null.
  setViewHost(hostId: string | null): void;
  // How this screen opens a ticket made from a chat (in place on the wide board); null for the default.
  setTicketOpener(open: ((source: Source, issueId: string) => void) | null): void;
}

export const ChatHostContext = createContext<ChatHostControl | null>(null);

const NO_CHAT: ChatHostControl = { available: false, open: false, toggle() {}, openChat() {}, close() {}, setViewHost() {}, setTicketOpener() {} };

export function useChatHost(): ChatHostControl {
  return useContext(ChatHostContext) ?? NO_CHAT;
}

// --- Clearance for the phone's floating button ----------------------------------------------------

export const FabClearanceContext = createContext<((id: string, height: number) => void) | null>(null);

// Wraps what a screen docks at its bottom edge (the comment box with the Latest pill and the Undo row,
// a pull request's line comment box): its height keeps the floating chat button above it.
export function ChatFabClearance({ style, children }: { style?: StyleProp<ViewStyle>; children: ReactNode }) {
  const report = useContext(FabClearanceContext);
  const id = useId();
  useEffect(() => () => report?.(id, 0), [report, id]);
  return (
    <View style={style} onLayout={report ? (event) => report(id, Math.ceil(event.nativeEvent.layout.height)) : undefined}>
      {children}
    </View>
  );
}

// --- The button --------------------------------------------------------------------------------

// The unread count, as the chat list's rows draw it.
export function UnreadBadge({ theme, count, ring = false }: { theme: PluginTheme; count: number; ring?: boolean }) {
  const colors = paletteOf(theme);
  return (
    <View
      style={{
        minWidth: 18,
        height: 18,
        borderRadius: radii.full,
        paddingHorizontal: space[1],
        alignItems: "center",
        justifyContent: "center",
        backgroundColor: colors.badge,
        ...(ring ? { borderWidth: 2, borderColor: colors.page, minWidth: 22, height: 22, borderRadius: radii.full } : {}),
      }}
    >
      <Text style={{ color: colors.badgeText, ...font.micro, fontWeight: weight.semibold }}>{count > 99 ? "99+" : count}</Text>
    </View>
  );
}

// "Chat" on every screen: at the top of the wide layout's right-hand column, or floating at the
// bottom right on a phone. The unread count and the replying spinner sit on its corners, drawn over
// it, so neither moves anything when it comes or goes.
export function ChatButton({ theme, variant, open, state, onPress }: { theme: PluginTheme; variant: "dock" | "fab"; open: boolean; state: ChatButtonState; onPress(): void }) {
  const colors = paletteOf(theme);
  const fab = variant === "fab";
  const size = fab ? 48 : 36;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel="Chat"
      accessibilityValue={state.value ? { text: state.value } : undefined}
      accessibilityState={{ expanded: open }}
      onPress={onPress}
      // The dock's 36 plus 4 of slop all round is 44; the floating one is 48 drawn.
      hitSlop={fab ? 0 : 4}
      style={({ pressed }) => ({
        width: size,
        height: size,
        borderRadius: fab ? size / 2 : radii.lg,
        alignItems: "center",
        justifyContent: "center",
        backgroundColor: fab ? colors.primary : pressed || open ? colors.selected : "transparent",
        opacity: fab && pressed ? 0.85 : 1,
        ...(fab ? { borderWidth: 1, borderColor: colors.border, elevation: 4 } : {}),
      })}
    >
      <Icon name="MessageCircle" size={fab ? 22 : 18} color={fab ? colors.primaryText : open ? colors.text : colors.textMuted} />
      {state.unread ? (
        <View pointerEvents="none" style={{ position: "absolute", top: fab ? -4 : -5, right: fab ? -4 : -7 }}>
          <UnreadBadge theme={theme} count={state.unread} ring />
        </View>
      ) : null}
      {state.replying ? (
        <View
          pointerEvents="none"
          accessibilityElementsHidden
          importantForAccessibility="no-hide-descendants"
          style={{ position: "absolute", bottom: fab ? -3 : -4, right: fab ? -3 : -5, width: 18, height: 18, borderRadius: radii.full, alignItems: "center", justifyContent: "center", backgroundColor: colors.page, borderWidth: 1, borderColor: colors.border }}
        >
          <ActivityIndicator size="small" color={colors.textMuted} style={{ transform: [{ scale: 0.55 }] }} />
        </View>
      ) : null}
    </Pressable>
  );
}

// The wide layout's column: the button at the top, its keys under it.
export function ChatDock({ theme, open, state, onPress }: { theme: PluginTheme; open: boolean; state: ChatButtonState; onPress(): void }) {
  const colors = paletteOf(theme);
  return (
    <View accessibilityLabel="Chat dock" style={{ width: CHAT_DOCK_WIDTH, alignItems: "center", gap: space[1], paddingTop: space[2], borderLeftWidth: 1, borderLeftColor: colors.border, backgroundColor: colors.page }}>
      <ChatButton theme={theme} variant="dock" open={open} state={state} onPress={onPress} />
      <View pointerEvents="none" style={{ transform: [{ scale: 0.85 }] }}>
        <KeyHint action="chat.toggle" />
      </View>
    </View>
  );
}
