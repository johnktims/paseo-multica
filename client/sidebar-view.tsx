import type { PluginOpenScreenInput, PluginSidebarViewProps } from "@getpaseo/plugin/client";
import { InboxView } from "./inbox-view";
import { useState } from "react";
import { View } from "react-native";
import { useOwnHostId } from "./host-links";
import { useShownHosts } from "./hosts";
import { applyNavTarget, Nav, type NavTarget, type Section } from "./nav";
import type { BoardViewName } from "../shared/contracts";
import { ScreenRoot } from "./screen-root";
import { useCurrentOnScreen, useRegisterCompactInboxSidebar, useSidebarViewPresence } from "./sidebar-presence";
import { sourceParams } from "./source";
import { useOpener } from "./open-on";
import { sectionHost } from "./routing";
import { ISSUES_LIST, LIST_PARAM } from "./screen-title";

// The navigation as a Paseo sidebar view (Settings → Sidebar → Sidebar view). Paseo renders it once
// for all hosts, from one host's installation. A ticket opens on its own host, the board on the
// board's host, a list shown from one host on that host and a merged list here (routing.ts).
export function MulticaSidebarView(props: PluginSidebarViewProps & { openScreen(input: PluginOpenScreenInput): void }) {
  const host = useOwnHostId();
  // While this view is on screen, a wide Multica screen drops its own rail (a phone has none).
  const present = useSidebarViewPresence();
  if (!host) return null;
  return (
    <View style={{ flex: 1 }} onLayout={(event) => present(props.layout.compact ? 0 : event.nativeEvent.layout.width)}>
      <ScreenRoot screenHost={host} paseo={{ kind: "sidebar", hostId: host, navigation: props.navigation, active: props.active }}>
        {props.layout.compact ? <SidebarInbox {...props} /> : <SidebarNav {...props} />}
      </ScreenRoot>
    </View>
  );
}

function SidebarInbox({ theme, layout, dismiss, openScreen }: PluginSidebarViewProps & { openScreen(input: PluginOpenScreenInput): void }) {
  useRegisterCompactInboxSidebar();
  const [more, setMore] = useState(false);
  const opener = useOpener(openScreen);
  function openBoard(params: Record<string, string>) {
    dismiss();
    opener.open(opener.here, { screenId: "board", params });
  }
  return (
    <View testID="multica-sidebar-inbox" style={{ flex: 1 }}>
      <View style={{ flex: 1 }} pointerEvents={more ? "none" : "auto"} aria-hidden={more}
        accessibilityElementsHidden={more} importantForAccessibility={more ? "no-hide-descendants" : "auto"}>
        <InboxView theme={theme} compact openScreen={openScreen} beforeOpen={dismiss}
          onOpenNavigation={() => setMore(true)}
          onNewIssue={() => openBoard({ section: "board", create: "1" })} />
      </View>
      {more && (
        <View testID="multica-sidebar-more" style={{ position: "absolute", top: 0, right: 0, bottom: 0, left: 0 }}>
          <SidebarNav theme={theme} layout={layout} openScreen={openScreen} onBackToInbox={() => setMore(false)}
            dismiss={() => { setMore(false); dismiss(); }} />
        </View>
      )}
    </View>
  );
}

function SidebarNav({ theme, layout, dismiss, openScreen, onBackToInbox }: Pick<PluginSidebarViewProps, "theme" | "layout" | "dismiss"> & {
  openScreen(input: PluginOpenScreenInput): void;
  onBackToInbox?(): void;
}) {
  const hosts = useShownHosts();
  const opener = useOpener(openScreen);
  const current = useCurrentOnScreen<{ section: Section; view: BoardViewName }>();
  function navigate(target: NavTarget) {
    if (target.section === "ticket") {
      opener.open(target.ticket.hostId, { screenId: "issue", params: { issueId: target.ticket.issueId, scope: "all", ...sourceParams(target.ticket), ...(target.ticket.identifier ? { identifier: target.ticket.identifier } : {}), ...(layout.compact && target.ticket.title ? { title: target.ticket.title } : {}), ...(layout.compact ? { [LIST_PARAM]: ISSUES_LIST } : {}) } });
    } else {
      const board = target.section === "board" ? (target.hostId ?? hosts.board.hostId) : hosts.board.hostId;
      const section = applyNavTarget(target, hosts);
      if (section !== "ticket") opener.open(sectionHost(section, { here: opener.here, board, shown: hosts.shown.map((source) => source.hostId) }), { screenId: "board", params: { section, ...(section === "inbox" ? { at: String(Date.now()) } : {}) } });
    }
    dismiss();
  }
  return (
    <View style={{ flex: 1 }}>
      <Nav theme={theme} compact={layout.compact} current={layout.compact ? null : current} onNavigate={navigate} onBackToInbox={onBackToInbox} onNewIssue={() => {
          opener.open(opener.here, { screenId: "board", params: { section: "board", create: "1" } });
          dismiss();
        }} onChat={() => {
          opener.open(opener.here, { screenId: "board", params: { chat: "open", at: String(Date.now()) } });
          dismiss();
        }} />
    </View>
  );
}
