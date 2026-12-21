// The chat on every Multica screen (issue #105), mounted once per screen by ScreenRoot. Wide: the
// Chat button sits at the right end of each screen's own top row (HeaderChatButton, issue #111), and
// the side panel beside whatever the screen shows (open, expanded and the chat shown are the
// device's, so every screen shows the same panel). Phone:
// a floating button at the bottom right, above whatever the screen docks there, that opens the chat
// as a sheet over the screen; the screen stays mounted under it, so closing the sheet finds it as it
// was (scroll, open ticket, unsent text, tab). Hidden while no shown host has chats (a local
// connection, a host that is down or off).
import { useLayer } from "./layers";
import type { PluginTheme } from "@getpaseo/plugin";
import type { PluginOpenScreenInput } from "@getpaseo/plugin/client";
import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { justFlipped } from "./layout-flip";
import { FLIP_MOUNT_MS, homeId, isTop } from "./screen-top";
import { BackHandler, View } from "react-native";
import type { ChatPage } from "../shared/chat-page";
import { useChatLists, useChatPrefs } from "./chat-data";
import { chatAvailability, chatButtonState, fabBottom, panelAfter, type PanelAction } from "./chat-dock-model";
import { chatPanelPlacement } from "./pane-layout";
import { ChatButton, ChatHostContext, CHAT_PANEL_WIDTH, FAB_INSET, FabClearanceContext, FabInsetContext, type ChatHostControl } from "./chat-panel";
import { ChatHome } from "./chat-view";
import { useShownHosts } from "./hosts";
import { useKeyboard } from "./keyboard";
import { useOpener } from "./open-on";
import { ISSUES_LIST, LIST_PARAM } from "./screen-title";
import { useShortcut, useShortcutScope } from "./shortcut-runtime";
import { sourceParams, type Source } from "./source";
import { updateViewSettings } from "./view-prefs";
import { Presence } from "./motion-views";
import { distance, duration } from "./motion";
import { CHAT_PANEL_DEFAULTS } from "../shared/contracts";
import { paletteOf } from "./palette";
import { CreatedNoticeRow } from "./created-notice";
import { useStoredState } from "./use-stored";

export interface ChatHostProps {
  theme: PluginTheme;
  compact: boolean;
  // The screen's params: `chat` ("open", "new", "toggle") with `at` opens it (the Command Center,
  // the plugin's sidebar view, the keys from outside Multica); a phone's own Chat screen has no button.
  params?: Record<string, string>;
  openScreen(input: PluginOpenScreenInput): void;
  // The host of the record the screen shows (a ticket, a pull request, a pinned inbox), else null.
  viewHost: string | null;
  // Phone: the floating button. The plugin's sidebar view leaves it out and shows Chat among its
  // Inbox actions instead (SWE-2696), so it covers no rows and no Paseo control.
  fab?: boolean;
}

function updatePanel(action: PanelAction) {
  updateViewSettings((current) => {
    const before = current.chat ?? CHAT_PANEL_DEFAULTS;
    const after = panelAfter(before, action);
    return after === before ? current : { ...current, chat: after };
  });
}

export function ChatHost({ theme, compact, params, openScreen, viewHost: recordHost, fab: withFab = true, children }: ChatHostProps & { children: ReactNode }) {
  const colors = paletteOf(theme);
  const hosts = useShownHosts();
  const lists = useChatLists(hosts.shown);
  const prefs = useChatPrefs();
  const keyboard = useKeyboard();
  const opener = useOpener(openScreen);
  const { available, reserve } = chatAvailability({ supportedHosts: lists.supported.map((source) => source.hostId), staleHosts: hosts.down, loading: lists.loading });
  const state = chatButtonState(lists.rows);
  // Kept through a layout flip, so a home screen drawn again finds its sheet still open.
  const [sheetOpen, setSheetOpen] = useStoredState(`chat-sheet:${homeId("", params ?? {})}`, false, { afterFlip: true });
  const [fabHidden, setFabHidden] = useState(false);
  const [shownHost, setShownHost] = useState<string | null>(null);
  const viewHost = recordHost ?? shownHost;
  // The ticket or pull request in view, offered to the chat as context.
  const [page, setPage] = useState<ChatPage | null>(null);
  // Bumped to open New chat, and (wide) to put the cursor in the message box when you open the panel.
  const [newRequest, setNewRequest] = useState(0);
  const [focusRequest, setFocusRequest] = useState(0);
  const [clearances, setClearances] = useState<Record<string, number>>({});
  const [hostWidth, setHostWidth] = useState(0);
  const ticketOpener = useRef<((source: Source, issueId: string) => void) | null>(null);

  // The wide layout's panel was open when the window narrowed (a rotation, an iPad split): the screen
  // on top opens the phone's sheet (screen-top.ts), so the chat stays in view.
  const screenHost = hosts.screenHost;
  const wasWide = useRef<boolean | null>(null);
  useEffect(() => {
    const flipped = compact && (wasWide.current === true || (wasWide.current === null && justFlipped(Date.now(), FLIP_MOUNT_MS)));
    wasWide.current = !compact;
    // A phone's Chat screen is the chat already.
    if (!flipped || !prefs.open || params?.section === "chat") return;
    const me = homeId(screenHost, params ?? {});
    // After the screens a narrowing home opens have mounted.
    const timer = setTimeout(() => {
      if (isTop(me)) setSheetOpen(true);
    }, 600);
    return () => clearTimeout(timer);
  }, [compact]);
  // The phone's sheet was open when the window widened (a rotation): the wide layout shows it as the
  // panel, and the sheet is the panel's again (above) should it narrow once more.
  useEffect(() => {
    if (compact || !sheetOpen) return;
    setSheetOpen(false);
    if (!prefs.open) updatePanel({ kind: "open" });
  }, [compact, sheetOpen]);
  const open = available && (compact ? sheetOpen : prefs.open || sheetOpen);
  const expanded = open && !compact && prefs.expanded;

  const openChat = (options: { startNew?: boolean } = {}) => {
    if (compact) setSheetOpen(true);
    else updatePanel({ kind: "open" });
    if (options.startNew) setNewRequest(Date.now());
    else if (!compact) setFocusRequest(Date.now());
  };
  // Closing the phone's sheet (its X, Esc, Android's Back) closes the wide panel too, so neither layout
  // opens the chat again after a rotation.
  const dismissSheet = () => {
    setSheetOpen(false);
    updatePanel({ kind: "close" });
  };
  const close = () => (compact ? dismissSheet() : updatePanel({ kind: "close" }));
  const toggle = () => (open ? close() : openChat());

  // From outside this screen: the Command Center, the plugin's sidebar view, the keys on another Paseo screen.
  useEffect(() => {
    const action = params?.chat;
    if (action === "open" || action === "toggle") openChat();
    else if (action === "new") openChat({ startNew: true });
  }, [params?.chat, params?.at]);

  // Mod+J, Mod+Shift+J and G C, in place on every Multica screen.
  useShortcut("chat.toggle", () => void (available && toggle()));
  useShortcut("chat.new", () => void (available && openChat({ startNew: true })));
  useShortcut("go.chat", () => void (available && openChat()));
  // Esc closes the phone's sheet (on a phone with a keyboard), and Android's back button too, before
  // anything else.
  const sheetScope = useShortcutScope("chat", compact && open);
  useShortcut("chat.close", () => close(), { scope: sheetScope });
  useEffect(() => {
    if (!compact || !open) return;
    const subscription = BackHandler.addEventListener("hardwareBackPress", () => {
      dismissSheet();
      return true;
    });
    return () => subscription.remove();
  }, [compact, open]);

  const report = useCallback((id: string, height: number) => {
    setClearances((current) => {
      if ((current[id] ?? 0) === height) return current;
      const next = { ...current };
      if (height > 0) next[id] = height;
      else delete next[id];
      return next;
    });
  }, []);

  const control: ChatHostControl = {
    available,
    header: !compact,
    reserve,
    state,
    open,
    toggle,
    openChat,
    close,
    setViewHost: setShownHost,
    setPage,
    setFabHidden,
    setTicketOpener: (fn) => {
      ticketOpener.current = fn;
    },
  };

  const openTicket = (source: Source, issueId: string) => {
    if (compact) setSheetOpen(false);
    if (ticketOpener.current) return ticketOpener.current(source, issueId);
    opener.open(source.hostId, { screenId: "issue", params: { issueId, scope: "all", ...sourceParams(source), ...(compact ? { [LIST_PARAM]: ISSUES_LIST } : {}) } });
  };

  const home = (mode: "panel" | "full" | "screen") => (
    <ChatHome
      theme={theme}
      compact={compact}
      mode={mode}
      viewHost={viewHost}
      page={page}
      newRequest={newRequest}
      focusRequest={focusRequest}
      onClose={close}
      onExpand={mode === "panel" ? () => updatePanel({ kind: "expand", expanded: true }) : undefined}
      onCollapse={mode === "full" ? () => updatePanel({ kind: "expand", expanded: false }) : undefined}
      onOpenTicket={openTicket}
    />
  );

  // A phone's own Chat screen (the navigation's Chat) needs no button to itself.
  const chatScreen = compact && params?.section === "chat";
  const fab = withFab ? fabBottom(Object.values(clearances), open || keyboard.top !== null || chatScreen || fabHidden) : null;
  // The phone's sheet is a layer over the screen: Escape there closes the sheet, not what is beneath.
  useLayer(compact && open);

  if (compact) {
    return (
      <ChatHostContext.Provider value={control}>
        <FabClearanceContext.Provider value={report}>
          <FabInsetContext.Provider value={available && fab !== null ? FAB_INSET : 0}>
          <View style={{ flex: 1 }}>
            <View style={{ flex: 1 }} accessibilityElementsHidden={open} importantForAccessibility={open ? "no-hide-descendants" : "auto"}>
              {children}
            </View>
            {available && fab !== null ? (
              <View pointerEvents="box-none" style={{ position: "absolute", right: 16, bottom: fab }}>
                <ChatButton theme={theme} variant="fab" open={open} state={state} onPress={() => openChat()} />
              </View>
            ) : null}
            <CreatedNoticeRow theme={theme} compact onOpen={openTicket} />
            {/* The sheet rises a little and fades in (150 ms), and fades out (100 ms), as Multica's panel does. */}
            <Presence testID="chat-sheet" show={open} appear from="bottom" by={distance.panel} enterMs={duration.base} style={{ position: "absolute", top: 0, left: 0, right: 0, bottom: 0 }}>
              <View accessibilityViewIsModal style={{ flex: 1, backgroundColor: colors.page }}>
                {home("screen")}
              </View>
            </Presence>
          </View>
          </FabInsetContext.Provider>
        </FabClearanceContext.Provider>
      </ChatHostContext.Provider>
    );
  }

  // Beside the screen while it keeps the rail and a usable ticket pane, else over its right side
  // (issue #157, pane-layout.ts), so nothing is squeezed past use.
  const over = !expanded && chatPanelPlacement(hostWidth) === "over";
  return (
    <ChatHostContext.Provider value={control}>
      <View style={{ flex: 1, flexDirection: "row", backgroundColor: colors.page }} onLayout={(event) => setHostWidth(Math.round(event.nativeEvent.layout.width))}>
        {/* Hidden, not unmounted, while the chat is expanded: the screen keeps its place. */}
        <View style={{ flex: 1, minWidth: 0, display: expanded ? "none" : "flex" }}>{children}</View>
        {/* The column takes its width at once (the screen beside it reflows once, not every frame);
            the panel in it slides in from the right and fades (150 ms), and fades out (100 ms). */}
        <Presence
          testID="chat-panel"
          show={open}
          appear
          from="right"
          by={distance.panel}
          enterMs={duration.base}
          style={
            expanded
              ? { flex: 1, minWidth: 0 }
              : over
                ? { position: "absolute", top: 0, right: 0, bottom: 0, width: Math.min(CHAT_PANEL_WIDTH, hostWidth), borderLeftWidth: 1, borderLeftColor: colors.divider, backgroundColor: colors.page, zIndex: 10, ...colors.popoverShadow }
                : { width: CHAT_PANEL_WIDTH, borderLeftWidth: 1, borderLeftColor: colors.divider }
          }
        >
          {home(expanded ? "full" : "panel")}
        </Presence>
        <CreatedNoticeRow theme={theme} compact={false} onOpen={openTicket} />
      </View>
    </ChatHostContext.Provider>
  );
}
