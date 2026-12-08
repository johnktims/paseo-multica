import type { PluginOpenScreenInput, PluginSidebarViewProps } from "@getpaseo/plugin/client";
import { View } from "react-native";
import { useOwnHostId } from "./host-links";
import { useShownHosts } from "./hosts";
import { applyNavTarget, Nav, type NavTarget } from "./nav";
import { ScreenRoot } from "./screen-root";
import { rememberTicket } from "./screen";
import { sourceParams } from "./source";

// The navigation as a Paseo sidebar view (Settings → Sidebar → Sidebar view). Paseo renders it once
// for all hosts, from one host's installation; entries open the Multica screen there.
export function MulticaSidebarView(props: PluginSidebarViewProps & { openScreen(input: PluginOpenScreenInput): void }) {
  const host = useOwnHostId();
  if (!host) return null;
  return (
    <ScreenRoot screenHost={host}>
      <SidebarNav {...props} />
    </ScreenRoot>
  );
}

function SidebarNav({ theme, layout, dismiss, openScreen }: PluginSidebarViewProps & { openScreen(input: PluginOpenScreenInput): void }) {
  const hosts = useShownHosts();
  function navigate(target: NavTarget) {
    if (target.section === "ticket") {
      rememberTicket({ ...target.ticket, scope: "all" });
      openScreen({ screenId: "issue", params: { issueId: target.ticket.issueId, scope: "all", ...sourceParams(target.ticket) } });
    } else {
      const section = applyNavTarget(target, hosts);
      openScreen({ screenId: "board", params: { section } });
    }
    dismiss();
  }
  return (
    <View style={{ flex: 1 }}>
      <Nav theme={theme} compact={layout.compact} current={null} onNavigate={navigate} onNewIssue={() => {
          openScreen({ screenId: "board", params: { section: "board", create: "1" } });
          dismiss();
        }} />
    </View>
  );
}
