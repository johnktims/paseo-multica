import type { PluginClientContext, PluginSidebarItemProps } from "@getpaseo/plugin/client";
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
import { MulticaSidebarView } from "./client/sidebar-view";
import { lastTicketSource } from "./client/view-prefs-model";
import { updateViewSettings, useViewSettings } from "./client/view-prefs";
import { sourceParams, parseSourceKey } from "./client/source";
import { openOn } from "./client/open-on";
import { movedByPicker } from "./client/routing";
import { ownHostId } from "./client/host-links";
import { issueScreenTitle } from "./client/screen-title";

// Opens Multica. The first open of a session returns to the last ticket, opened by its own host's
// copy of the plugin (routing.ts) so Paseo's header names that host.
function MulticaItem({ currentScreen, openScreen, host }: PluginSidebarItemProps) {
  const { settings } = useViewSettings();
  // Keeps Jump to next readable for the Command Center's toggle while no Multica screen is open.
  useJumpToNext();
  function open() {
    openScreen({ screenId: "board" });
    const ticket = settings.lastTicket;
    const ticketSource = lastTicketSource(settings, host.id);
    // A moment later, so the board is on the stack first and back from the ticket returns to it.
    if (!currentScreen && ticket && ticketSource) {
      const source = parseSourceKey(ticketSource);
      const input = { screenId: "issue", params: { issueId: ticket.issueId, scope: ticket.scope, ...sourceParams(source), ...(ticket.identifier ? { identifier: ticket.identifier } : {}) } };
      setTimeout(() => openOn(source.hostId, input, { host: host.id, openScreen }), 50);
    }
  }
  return <SidebarRow icon="LayoutDashboard" active={currentScreen !== null} onPress={open} />;
}

// A screen Paseo's host picker moved to another host shows that host's Multica (client/moved.tsx),
// and its title says so. The title runs in the copy of the plugin that renders the screen.
const movedHere = (params: Record<string, string>) => movedByPicker(params, ownHostId());

export default function contribute(client: PluginClientContext) {
  const stopLink = registerInstallation(client);
  client.addScreen({
    id: "board",
    // A phone shows the title in its header bar: Search names itself.
    title: (params) => (params.section === "search" && !movedHere(params) ? "Search" : "Multica"),
    Component: (props) => <MulticaScreen {...props} openScreen={client.openScreen} />,
  });
  client.addScreen({
    id: "issue",
    title: (params) => issueScreenTitle(params, { moved: movedHere(params), inboxList: isInboxScope(params.scope) }),
    Component: (props) => <IssueScreen {...props} openScreen={client.openScreen} />,
  });
  // A phone shows the title in its header bar, so it names the pull request ("checkout-web#101").
  client.addScreen({ id: "pr", title: (params) => (movedHere(params) ? "Pull requests" : params.repo && params.number ? `${params.repo.split("/").pop()}#${params.number}` : "Pull request"), Component: (props) => <PrScreen {...props} openScreen={client.openScreen} /> });
  client.addSidebarHeaderItem({ id: "board", title: "Multica", Component: MulticaItem });
  // Older apps have no sidebar views; the screen's rail covers them.
  if (typeof client.addSidebarView === "function") {
    client.addSidebarView({ id: "navigation", title: "Multica", Component: (props) => <MulticaSidebarView {...props} openScreen={client.openScreen} /> });
  }
  client.addSettingsScreen({ id: "notifications", title: "Notifications", icon: "Bell", Component: PushSettings });
  client.addSettingsScreen({ id: "navigation", title: "Navigation", icon: "PanelLeft", Component: NavSettings });
  client.addSettingsScreen({ id: "connections", title: "Connections", icon: "Database", Component: ConnectionSettings });
  client.addSettingsScreen({ id: "rapid-review", title: "Rapid review", icon: "FastForward", Component: RapidSettings });
  client.addSettingsScreen({ id: "keyboard", title: "Keyboard", icon: "Keyboard", Component: KeyboardSettings });
  client.addSettingsScreen({ id: "commands", title: "Commands", icon: "SquareTerminal", Component: CommandSettings });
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
        context.openScreen({ screenId: "board", params: { paseo: "1", at } });
      } else if (run.kind === "create") {
        context.openScreen({ screenId: "board", params: { create: "1", at } });
      } else if (run.kind === "chat") {
        // The Multica screen opens (or toggles) its chat: a side panel on wide layouts (issue #100).
        context.openScreen({ screenId: "board", params: { chat: run.action, at } });
      } else {
        context.openScreen({ screenId: "board", params: { section: run.section, at, ...(run.view ? { boardView: run.view } : {}), ...(run.projects ? { projects: "1" } : {}) } });
      }
    },
  });
  const stopLive = connectLive();
  return () => {
    stopShortcuts();
    stopLive();
    stopLink();
  };
}
