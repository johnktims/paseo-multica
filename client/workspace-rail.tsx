import type { PluginTheme } from "@getpaseo/plugin";
import type { PluginOpenScreenInput } from "@getpaseo/plugin/client";
import type { ReactNode } from "react";
import { View } from "react-native";
import { useShownHosts } from "./hosts";
import { applyNavTarget, Nav, type NavTarget } from "./nav";
import { useOpener } from "./open-on";
import { RAIL_WIDTH } from "./pane-layout";
import { paletteOf } from "./palette";
import { sectionHost } from "./routing";
import { useInboxSidebar } from "./sidebar-presence";
import { sourceParams } from "./source";

// A wide ticket opened from the selected Multica sidebar is a screen of its own, outside the board
// screen's rail. With the sidebar holding the Inbox, that ticket keeps Multica's navigation beside
// it (Issues, Projects, Pull requests), so the main view is always one click away.
export function WithWorkspaceRail({ theme, compact, openScreen, children }: { theme: PluginTheme; compact: boolean; openScreen(input: PluginOpenScreenInput): void; children: ReactNode }) {
  const inboxInSidebar = useInboxSidebar();
  if (compact || !inboxInSidebar) return <>{children}</>;
  const colors = paletteOf(theme);
  return (
    <View style={{ flex: 1, flexDirection: "row", backgroundColor: colors.page }}>
      <View testID="multica-workspace-navigation" style={{ width: RAIL_WIDTH, borderRightWidth: 1, borderRightColor: colors.divider }}>
        <TicketRail theme={theme} openScreen={openScreen} />
      </View>
      <View style={{ flex: 1, minWidth: 0 }}>{children}</View>
    </View>
  );
}

function TicketRail({ theme, openScreen }: { theme: PluginTheme; openScreen(input: PluginOpenScreenInput): void }) {
  const hosts = useShownHosts();
  const opener = useOpener(openScreen);
  function navigate(target: NavTarget) {
    if (target.section === "ticket") {
      opener.open(target.ticket.hostId, { screenId: "issue", params: { issueId: target.ticket.issueId, scope: "all", ...sourceParams(target.ticket), ...(target.ticket.identifier ? { identifier: target.ticket.identifier } : {}) } });
      return;
    }
    const board = target.section === "board" ? (target.hostId ?? hosts.board.hostId) : hosts.board.hostId;
    const section = applyNavTarget(target, hosts);
    if (section !== "ticket") opener.open(sectionHost(section, { here: opener.here, board, shown: hosts.shown.map((source) => source.hostId) }), { screenId: "board", params: { section, at: String(Date.now()) } });
  }
  return (
    <Nav theme={theme} compact={false} current={null} inboxInSidebar onNavigate={navigate}
      onNewIssue={() => opener.open(opener.here, { screenId: "board", params: { section: "board", create: "1", at: String(Date.now()) } })}
      onChat={() => opener.open(opener.here, { screenId: "board", params: { chat: "open", at: String(Date.now()) } })} />
  );
}
