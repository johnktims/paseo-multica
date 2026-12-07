import type { PluginClientContext, PluginSidebarItemProps } from "@getpaseo/plugin/client";
import { SidebarRow } from "@getpaseo/plugin/client/ui";
import { IssueScreen } from "./client/issue-screen";
import { connectLive } from "./client/live";
import { PrScreen } from "./client/pr-screen";
import { PushSettings } from "./client/push-settings";
import { MulticaScreen } from "./client/screen";
import { INBOX_LIST_SCOPE, INBOX_SCOPE } from "./client/ticket-queue";
import { useViewPrefs } from "./client/view-prefs";

function MulticaItem({ currentScreen, openScreen }: PluginSidebarItemProps) {
  const { lastTicket } = useViewPrefs().prefs;
  function open() {
    openScreen({ screenId: "board" });
    if (!currentScreen && lastTicket) openScreen({ screenId: "issue", params: lastTicket });
  }
  return <SidebarRow icon="LayoutDashboard" active={currentScreen !== null} onPress={open} />;
}

export default function contribute(client: PluginClientContext) {
  client.addScreen({
    id: "board",
    title: "Multica",
    Component: (props) => <MulticaScreen {...props} openScreen={client.openScreen} />,
  });
  client.addScreen({
    id: "issue",
    title: (params) => (params.scope === INBOX_SCOPE || params.scope === INBOX_LIST_SCOPE ? "Inbox" : "Ticket"),
    Component: (props) => <IssueScreen {...props} openScreen={client.openScreen} />,
  });
  client.addScreen({ id: "pr", title: "Pull request", Component: PrScreen });
  client.addSidebarHeaderItem({ id: "board", title: "Multica", Component: MulticaItem });
  client.addSettingsScreen({ id: "notifications", title: "Notifications", icon: "Bell", Component: PushSettings });
  const stopLive = connectLive(client);
  return () => stopLive();
}
