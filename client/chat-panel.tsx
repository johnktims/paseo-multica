// The chat's hooks into the other screens (issues #100, #105): the control every Multica screen's
// chat host provides (chat-host.tsx), the button that opens it, and the clearance a screen reports
// for what it docks at the bottom, which the phone's floating button stays above. Kept apart from
// chat-view.tsx so a ticket or a pull request needn't import the chat itself.
import type { PluginTheme } from "@getpaseo/plugin";
import { Icon } from "@getpaseo/plugin/client/ui";
import { createContext, useContext, useEffect, useId, useState, type ReactNode } from "react";
import { Pressable, Text, View, type StyleProp, type ViewStyle } from "react-native";
import { Spinner } from "./motion-views";
import { period } from "./motion";
import type { ChatPage } from "../shared/chat-page";
import { FAB_GAP, FAB_SIZE, type ChatButtonState } from "./chat-dock-model";
import { KeyHint } from "./shortcut-runtime";
import { rememberChat } from "./chat-dock-model";
import { updateViewSettings } from "./view-prefs";
import { sourceKey } from "./source";
import { CHAT_PANEL_DEFAULTS } from "../shared/contracts";
import { font, heights, iconSize, radii, space, weight } from "./tokens";
import { paletteOf } from "./palette";

// The side panel's width on wide layouts (pane-layout.ts).
export { CHAT_PANEL_WIDTH } from "./pane-layout";

type Source = { hostId: string; connection: string | null };

// What a screen reaches through its chat host.
export interface ChatHostControl {
  // Some shown host has chats (else the button is hidden).
  available: boolean;
  // Wide layouts: each screen draws the Chat button at the right end of its top row (HeaderChatButton).
  header: boolean;
  // Wide: hold the button's place while the hosts' first answers are on their way (chat-dock-model.ts).
  reserve: boolean;
  // The button's unread count and replying spinner.
  state: ChatButtonState;
  // The panel (wide) or the sheet (phone) is showing.
  open: boolean;
  toggle(): void;
  openChat(options?: { startNew?: boolean }): void;
  close(): void;
  // The host of the record the screen shows in place (the board's open ticket), or null.
  setViewHost(hostId: string | null): void;
  // The ticket or pull request the screen shows, which the chat offers as context (issue #156).
  setPage(page: ChatPage | null): void;
  // The phone's navigation (home) has its own Chat button beside New issue, so the floating one steps aside.
  setFabHidden(hidden: boolean): void;
  // How this screen opens a ticket made from a chat (in place on the wide board); null for the default.
  setTicketOpener(open: ((source: Source, issueId: string) => void) | null): void;
}

export const ChatHostContext = createContext<ChatHostControl | null>(null);

const NO_CHAT: ChatHostControl = { available: false, header: false, reserve: false, state: { unread: 0, replying: false, value: "" }, open: false, toggle() {}, openChat() {}, close() {}, setViewHost() {}, setPage() {}, setFabHidden() {}, setTicketOpener() {} };

export function useChatHost(): ChatHostControl {
  return useContext(ChatHostContext) ?? NO_CHAT;
}

// Opens one chat in the panel (wide) or the sheet (phone): an inbox row of a local chat, a chat turn
// on the Agents page or in Working (issue #157).
export function useOpenChat(): (source: Source, chatId: string) => void {
  const host = useContext(ChatHostContext);
  return (source, chatId) => {
    updateViewSettings((current) => ({ ...current, chat: rememberChat(current.chat ?? CHAT_PANEL_DEFAULTS, { source: sourceKey(source), chatId }, null) }));
    host?.openChat();
  };
}

// A screen tells the chat which ticket or pull request it shows (null: none), for as long as it shows it.
export function useChatPage(page: ChatPage | null): void {
  const { setPage } = useChatHost();
  const key = page ? [page.source, page.kind, page.id, page.label, page.title, page.url ?? ""].join("\u0000") : "";
  useEffect(() => {
    setPage(page);
    return () => setPage(null);
  }, [key, setPage]);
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

// The room a phone's scrolling list leaves at its end, so its last row can scroll clear of the
// floating chat button: the button's height and its gap while it shows, else 0.
export const FabInsetContext = createContext(0);

export function useFabInset(): number {
  return useContext(FabInsetContext);
}

// FAB_SIZE + FAB_GAP, for a host that shows the button.
export const FAB_INSET = FAB_SIZE + FAB_GAP;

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

// "Chat" on every screen: at the right end of the wide layout's top row of each screen, or floating
// at the bottom right on a phone. The unread count and the replying spinner sit on its corners, drawn
// over it, so neither moves anything when it comes or goes.
// The "rail" variant sits beside New issue at the top of the navigation (issue #120): a bordered
// square as tall as that button. The "toolbar" variant is a 44 pt icon target among the phone
// sidebar's Inbox actions (SWE-2696).
export function ChatButton({ theme, variant, open, state, onPress, size: railSize }: { theme: PluginTheme; variant: "header" | "fab" | "rail" | "toolbar"; open: boolean; state: ChatButtonState; onPress(): void; size?: number }) {
  const colors = paletteOf(theme);
  const fab = variant === "fab";
  const rail = variant === "rail";
  const toolbar = variant === "toolbar";
  const size = fab ? FAB_SIZE : rail ? (railSize ?? heights.row) : toolbar ? heights.tap : heights.button;
  // The keys show under the button while the pointer is on it (a tooltip), so they cost no width.
  const [hover, setHover] = useState(false);
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel="Chat"
      accessibilityValue={state.value ? { text: state.value } : undefined}
      accessibilityState={{ expanded: open }}
      onPress={onPress}
      onHoverIn={fab ? undefined : () => setHover(true)}
      onHoverOut={fab ? undefined : () => setHover(false)}
      // The header's 28 plus 8 of slop all round is 44; the floating one is 48 drawn.
      hitSlop={fab || rail || toolbar ? 0 : 8}
      style={({ pressed }) => ({
        width: size,
        height: size,
        borderRadius: fab ? size / 2 : rail ? radii.lg : radii.md,
        alignItems: "center",
        justifyContent: "center",
        backgroundColor: fab ? colors.primary : rail ? (pressed || open ? colors.selected : hover ? colors.hover : colors.page) : pressed || open ? colors.selected : hover ? colors.hover : "transparent",
        opacity: fab && pressed ? 0.85 : 1,
        ...(fab ? { borderWidth: 1, borderColor: colors.border, elevation: 4 } : rail ? { borderWidth: 1, borderColor: colors.border } : {}),
      })}
    >
      <Icon name="MessageCircle" size={fab ? 22 : iconSize.md} color={fab ? colors.primaryText : open ? colors.text : colors.textMuted} />
      {state.unread ? (
        <View pointerEvents="none" style={{ position: "absolute", top: fab ? -4 : toolbar ? 2 : -7, right: fab ? -4 : toolbar ? 0 : -9 }}>
          <UnreadBadge theme={theme} count={state.unread} ring />
        </View>
      ) : null}
      {state.replying ? (
        <View
          pointerEvents="none"
          accessibilityElementsHidden
          importantForAccessibility="no-hide-descendants"
          style={{ position: "absolute", bottom: fab ? -3 : toolbar ? 2 : -6, right: fab ? -3 : toolbar ? 1 : -7, width: 18, height: 18, borderRadius: radii.full, alignItems: "center", justifyContent: "center", backgroundColor: colors.page, borderWidth: 1, borderColor: colors.border }}
        >
          <Spinner size={12} color={colors.textMuted} ms={period.spinChat} />
        </View>
      ) : null}
      {hover && !toolbar ? (
        <View pointerEvents="none" style={{ position: "absolute", top: size + space[1.5], right: 0, zIndex: 50 }}>
          <KeyHint action="chat.toggle" />
        </View>
      ) : null}
    </Pressable>
  );
}

// The Chat button at the right end of a wide screen's top row (issue #111): the same 28 px control on
// every screen, in the row the screen already has, so the content keeps the full width. Nothing on a
// phone (the floating button) or without chats; an empty box of its size while the hosts are asked,
// so it doesn't push the row's other controls when it appears.
export function HeaderChatButton({ theme }: { theme: PluginTheme }) {
  const chat = useChatHost();
  if (!chat.header) return null;
  if (!chat.available) return chat.reserve ? <View style={{ width: heights.button, height: heights.button }} /> : null;
  return (
    <View style={{ zIndex: 40 }}>
      <ChatButton theme={theme} variant="header" open={chat.open} state={chat.state} onPress={chat.toggle} />
    </View>
  );
}

// Chat among the phone sidebar's Inbox actions (SWE-2696): opens the chat as a sheet over the sidebar,
// which stays mounted under it (tab, filters, scroll). Nothing while no shown host has chats.
export function ToolbarChatButton({ theme }: { theme: PluginTheme }) {
  const chat = useChatHost();
  if (chat.header || !chat.available) return null;
  return <ChatButton theme={theme} variant="toolbar" open={chat.open} state={chat.state} onPress={() => chat.openChat()} />;
}
