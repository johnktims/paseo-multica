import type { PluginOpenScreenInput, PluginSidebarViewProps } from "@getpaseo/plugin/client";
import { View } from "react-native";
import { useOwnHostId } from "./host-links";
import { useShownHosts } from "./hosts";
import { applyNavTarget, Nav, type NavTarget, type Section } from "./nav";
import type { BoardViewName } from "../shared/contracts";
import { ScreenRoot } from "./screen-root";
import { rememberTicket } from "./screen";
import { useCurrentOnScreen, useSidebarViewPresence } from "./sidebar-presence";
import { sourceParams } from "./source";

// The navigation as a Paseo sidebar view (Settings → Sidebar → Sidebar view). Paseo renders it once
// for all hosts, from one host's installation; entries open the Multica screen there.
export function MulticaSidebarView(props: PluginSidebarViewProps & { openScreen(input: PluginOpenScreenInput): void }) {
  const host = useOwnHostId();
  // While this view is on screen, a wide Multica screen drops its own rail (a phone has none).
  const present = useSidebarViewPresence();
  if (!host) return null;
  return (
    <View style={{ flex: 1 }} onLayout={(event) => present(props.layout.compact ? 0 : event.nativeEvent.layout.width)}>
      <ScreenRoot screenHost={host}>
        <SidebarNav {...props} />
      </ScreenRoot>
    </View>
  );
}

function SidebarNav({ theme, layout, dismiss, openScreen }: PluginSidebarViewProps & { openScreen(input: PluginOpenScreenInput): void }) {
  const hosts = useShownHosts();
  const current = useCurrentOnScreen<{ section: Section; view: BoardViewName }>();
  function navigate(target: NavTarget) {
    if (target.section === "ticket") {
      rememberTicket({ ...target.ticket, scope: "all" });
      openScreen({ screenId: "issue", params: { issueId: target.ticket.issueId, scope: "all", ...sourceParams(target.ticket), ...(target.ticket.identifier ? { identifier: target.ticket.identifier } : {}) } });
    } else {
      const section = applyNavTarget(target, hosts);
      openScreen({ screenId: "board", params: { section } });
    }
    dismiss();
  }
  return (
    <View style={{ flex: 1 }}>
      <Nav theme={theme} compact={layout.compact} current={layout.compact ? null : current} onNavigate={navigate} onNewIssue={() => {
          openScreen({ screenId: "board", params: { section: "board", create: "1" } });
          dismiss();
        }} />
    </View>
  );
}
