import "./client/perf-start";
import type { PluginClientContext, PluginScreenProps, PluginSidebarItemProps, PluginSurfaceProps } from "@getpaseo/plugin/client";
import type { ComponentType } from "react";
import { SidebarRow } from "@getpaseo/plugin/client/ui";
import { registerInstallation } from "./client/host-links";
import { IssueScreen, isInboxScope } from "./client/issue-screen";
import { connectLive } from "./client/live";
import { ConnectionSettings } from "./client/connection-settings";
import { NavSettings } from "./client/nav-settings";
import { PrScreen } from "./client/pr-screen";
import { PushSettings } from "./client/push-settings";
import { KeyboardSettings } from "./client/keyboard-settings";
import { CommandSettings } from "./client/command-settings";
import { RapidSettings, toggleJumpToNext, useJumpToNext } from "./client/rapid-view";
import { registerShortcuts } from "./client/shortcut-runtime";
import { MulticaScreen } from "./client/screen";
import { inboxSidebarNow, onInboxSidebarChange, useInboxSidebar } from "./client/sidebar-presence";
import { MulticaSidebarView } from "./client/sidebar-view";
import { updateViewSettings } from "./client/view-prefs";
import { movedByPicker } from "./client/routing";
import { ownHostId } from "./client/host-links";
import { boardScreenTitle, issueScreenTitle } from "./client/screen-title";
import { onWideSectionChange, wideSectionOf } from "./client/wide-sections";
import { SettingsChatRow } from "./client/chat-sidebar";
import { PASEO_THEMES, usePaletteTheme } from "./client/palette";
import { usePaletteSource } from "./client/appearance";
import { AppearanceSettings } from "./client/appearance-settings";
import { PluginVersionSettings, UpdateNotice } from "./client/plugin-update-view";
import type { PluginTheme } from "@getpaseo/plugin";
import { perfMark } from "./client/perf";

// Every contribution's tree gets a theme that carries the plugin's palette (client/palette.ts): Multica's
// colours or the Paseo theme's, as Settings -> Appearance says, so a change reaches every component
// under it at once.
function themed<P extends { theme: PluginTheme }>(Component: ComponentType<P>): ComponentType<P> {
  return function Themed(props: P) {
    const theme = usePaletteTheme(props.theme, usePaletteSource());
    return <Component {...props} theme={theme} />;
  };
}

function MulticaItem({ currentScreen, openScreen }: PluginSidebarItemProps) {
  // Keeps Jump to next readable for the Command Center's toggle while no Multica screen is open.
  useJumpToNext();
  const inboxInSidebar = useInboxSidebar();
  if (inboxInSidebar) return null;
  const open = () => openScreen({ screenId: "board", params: { section: "inbox", at: String(Date.now()) } });
  return <SidebarRow icon="LayoutDashboard" active={currentScreen !== null} onPress={open} />;
}

// A screen Paseo's host picker moved to another host shows that host's Multica (client/moved.tsx),
// and its title says so. The title runs in the copy of the plugin that renders the screen.
const movedHere = (params: Record<string, string>) => movedByPicker(params, ownHostId());

export default function contribute(client: PluginClientContext) {
  perfMark("pluginEvaluated");
  // One component each for every registration, so adding a screen again keeps what it shows mounted.
  const BoardScreen = themed((props: PluginScreenProps) => <MulticaScreen {...props} openScreen={client.openScreen} />);
  const TicketScreen = themed((props: PluginScreenProps) => <IssueScreen {...props} openScreen={client.openScreen} />);
  const stopLink = registerInstallation(client);
  // Paseo works a screen's title out once per contribution and params, and on a cold link that is
  // before the sidebar view mounts and takes the Inbox. So when the sidebar takes or releases it,
  // the two screens whose titles depend on it are added again, and Paseo asks their titles anew. The
  // board screen is also added again when a wide layout switches its section in place.
  const addBoardScreen = () =>
    client.addScreen({
      id: "board",
      // A phone shows the title in its header bar: each section names itself (issue #154).
      title: (params) => boardScreenTitle(params, { moved: movedHere(params), inboxInSidebar: inboxSidebarNow(), shown: wideSectionOf(params) }),
      Component: BoardScreen,
    });
  const addIssueScreen = () =>
    client.addScreen({
      id: "issue",
      title: (params) => issueScreenTitle(params, { moved: movedHere(params), inboxList: isInboxScope(params.scope), inboxInSidebar: inboxSidebarNow() }),
      Component: TicketScreen,
    });
  let stopBoard = addBoardScreen();
  let stopIssue = addIssueScreen();
  const retitleBoard = () => {
    stopBoard();
    stopBoard = addBoardScreen();
  };
  const stopSidebarTitles = onInboxSidebarChange(() => {
    retitleBoard();
    stopIssue();
    stopIssue = addIssueScreen();
  });
  const stopSectionTitles = onWideSectionChange(retitleBoard);
  // A phone shows the title in its header bar, so it names the pull request ("checkout-web#101").
  client.addScreen({ id: "pr", title: (params) => (movedHere(params) ? "Pull requests" : params.repo && params.number ? `${params.repo.split("/").pop()}#${params.number}` : "Pull request"), Component: themed((props) => <PrScreen {...props} openScreen={client.openScreen} />) });
  client.addSidebarHeaderItem({ id: "board", title: "Multica", Component: MulticaItem });
  // Chat is not an item of Paseo's sidebar (issue #120): it is a button beside New issue in the plugin's own navigation, a button on every screen, and the keys.
  // Older apps have no sidebar views; the screen's rail covers them.
  if (typeof client.addSidebarView === "function") {
    client.addSidebarView({ id: "navigation", title: "Multica", Component: themed((props) => <MulticaSidebarView {...props} openScreen={client.openScreen} />) });
  }
  // Each settings tab starts with the Chat button (issue #105; client/chat-sidebar.tsx), then, when a
  // host has a plugin update, one quiet line with the button (issue #189; not on Plugin version itself).
  const withChat = (Settings: ComponentType<PluginSurfaceProps>, notice = true) =>
    themed(function SettingsWithChat(props: PluginSurfaceProps) {
      return (
        <>
          <SettingsChatRow theme={props.theme} host={props.host} openScreen={client.openScreen} />
          {notice ? <UpdateNotice theme={props.theme} compact={props.layout.compact} /> : null}
          <Settings {...props} />
        </>
      );
    });
  client.addSettingsScreen({ id: "notifications", title: "Notifications", icon: "Bell", Component: withChat(PushSettings) });
  client.addSettingsScreen({ id: "navigation", title: "Navigation", icon: "PanelLeft", Component: withChat(NavSettings) });
  client.addSettingsScreen({ id: "appearance", title: "Appearance", icon: "Palette", Component: withChat(AppearanceSettings) });
  client.addSettingsScreen({ id: "connections", title: "Connections", icon: "Database", Component: withChat(ConnectionSettings) });
  client.addSettingsScreen({ id: "rapid-review", title: "Rapid review", icon: "FastForward", Component: withChat(RapidSettings) });
  client.addSettingsScreen({ id: "keyboard", title: "Keyboard", icon: "Keyboard", Component: withChat(KeyboardSettings) });
  client.addSettingsScreen({ id: "commands", title: "Commands", icon: "SquareTerminal", Component: withChat(CommandSettings) });
  client.addSettingsScreen({ id: "plugin-version", title: "Plugin version", icon: "Download", Component: withChat(PluginVersionSettings, false) });
  // Keyboard shortcuts (client/shortcuts.ts), on apps that have them. An action run from the
  // Command Center, or with keys on a Multica screen that doesn't take them, opens the Multica
  // screen; that screen shows the hosts the navigation has selected on this device.
  const stopShortcuts = registerShortcuts(client, {
    open(context, run) {
      const at = String(Date.now());
      if (run.kind === "rapid") {
        toggleJumpToNext();
      } else if (run.kind === "paseo") {
        updateViewSettings((current) => (current.paseoOpen ? current : { ...current, paseoOpen: true }));
        context.openScreen({ screenId: "board", params: { section: "navigation", at } });
      } else if (run.kind === "create") {
        context.openScreen({ screenId: "board", params: { create: "1", at } });
      } else if (run.kind === "chat") {
        // No Multica screen took the key or the row, so no chat is in view: the Multica screen opens
        // with its chat open (issue #105), the side panel on wide layouts, the sheet over the
        // navigation on a phone. Toggle opens it; New chat opens it on New chat.
        context.openScreen({ screenId: "board", params: { chat: run.action === "new" ? "new" : "open", at } });
      } else {
        context.openScreen({ screenId: "board", params: { section: run.section, at, ...(run.view ? { boardView: run.view } : {}), ...(run.projects ? { projects: "1" } : {}) } });
      }
    },
  });
  // "Multica Light" and "Multica Dark" in Paseo's theme setting (apps that take plugin themes).
  const stopThemes = typeof client.addTheme === "function" ? PASEO_THEMES.map((theme) => client.addTheme({ ...theme, colors: { ...theme.colors } })) : [];
  const stopLive = connectLive();
  return () => {
    stopSidebarTitles();
    stopSectionTitles();
    stopBoard();
    stopIssue();
    for (const stop of stopThemes) stop();
    stopShortcuts();
    stopLive();
    stopLink();
  };
}
