import type { PluginClientContext, PluginSidebarItemProps } from "@getpaseo/plugin/client";
import { SidebarRow } from "@getpaseo/plugin/client/ui";
import { registerInstallation } from "./client/host-links";
import { IssueScreen, isInboxScope } from "./client/issue-screen";
import { connectLive } from "./client/live";
import { ConnectionSettings } from "./client/connection-settings";
import { NavSettings } from "./client/nav-settings";
import { PrScreen } from "./client/pr-screen";
import { PushSettings } from "./client/push-settings";
import { RapidSettings } from "./client/rapid-view";
import { MulticaScreen } from "./client/screen";
import { MulticaSidebarView } from "./client/sidebar-view";
import { lastTicketSource } from "./client/view-prefs-model";
import { useViewSettings } from "./client/view-prefs";
import { sourceParams, parseSourceKey } from "./client/source";

// Opens Multica. The first open of a session returns to the last ticket, on its own host.
function MulticaItem({ currentScreen, openScreen, host }: PluginSidebarItemProps) {
  const { settings } = useViewSettings();
  function open() {
    openScreen({ screenId: "board" });
    const ticket = settings.lastTicket;
    const ticketSource = lastTicketSource(settings, host.id);
    // A moment later, so the board is on the stack first and back from the ticket returns to it.
    if (!currentScreen && ticket && ticketSource) setTimeout(() => openScreen({ screenId: "issue", params: { issueId: ticket.issueId, scope: ticket.scope, ...sourceParams(parseSourceKey(ticketSource)), ...(ticket.identifier ? { identifier: ticket.identifier } : {}) } }), 50);
  }
  return <SidebarRow icon="LayoutDashboard" active={currentScreen !== null} onPress={open} />;
}

export default function contribute(client: PluginClientContext) {
  const stopLink = registerInstallation(client);
  client.addScreen({
    id: "board",
    title: "Multica",
    Component: (props) => <MulticaScreen {...props} openScreen={client.openScreen} />,
  });
  client.addScreen({
    id: "issue",
    title: (params) => (isInboxScope(params.scope) && !params.issueId ? "Inbox" : (params.identifier ?? "Ticket")),
    Component: (props) => <IssueScreen {...props} openScreen={client.openScreen} />,
  });
  // A phone shows the title in its header bar, so it names the pull request ("checkout-web#101").
  client.addScreen({ id: "pr", title: (params) => (params.repo && params.number ? `${params.repo.split("/").pop()}#${params.number}` : "Pull request"), Component: (props) => <PrScreen {...props} openScreen={client.openScreen} /> });
  client.addSidebarHeaderItem({ id: "board", title: "Multica", Component: MulticaItem });
  // Older apps have no sidebar views; the screen's rail covers them.
  if (typeof client.addSidebarView === "function") {
    client.addSidebarView({ id: "navigation", title: "Multica", Component: (props) => <MulticaSidebarView {...props} openScreen={client.openScreen} /> });
  }
  client.addSettingsScreen({ id: "notifications", title: "Notifications", icon: "Bell", Component: PushSettings });
  client.addSettingsScreen({ id: "navigation", title: "Navigation", icon: "PanelLeft", Component: NavSettings });
  client.addSettingsScreen({ id: "connections", title: "Connections", icon: "Database", Component: ConnectionSettings });
  client.addSettingsScreen({ id: "rapid-review", title: "Rapid review", icon: "FastForward", Component: RapidSettings });
  const stopLive = connectLive();
  return () => {
    stopLive();
    stopLink();
  };
}
