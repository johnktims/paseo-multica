import type { PluginOpenScreenInput, PluginSidebarViewProps } from "@getpaseo/plugin/client";
import { InboxView } from "./inbox-view";
import { View } from "react-native";
import { useOwnHostId } from "./host-links";
import { ConnectionSwitcher, HostButtons } from "./nav";
import { ScreenRoot } from "./screen-root";
import { useRegisterInboxSidebar, useSidebarViewPresence } from "./sidebar-presence";
import { useOpener } from "./open-on";

// The Inbox as a Paseo sidebar view (Settings → Sidebar → Sidebar view). Paseo renders it once for
// all hosts, from one host's installation. The sidebar is the Inbox alone: Issues, Projects and Pull
// requests live in the main Multica view (a phone's Issues button opens it).
export function MulticaSidebarView(props: PluginSidebarViewProps & { openScreen(input: PluginOpenScreenInput): void }) {
  const host = useOwnHostId();
  // Keep reporting width for workspaces opened from older plugin installations.
  const present = useSidebarViewPresence();
  if (!host) return null;
  return (
    <View style={{ flex: 1 }} onLayout={(event) => present(props.layout.compact ? 0 : event.nativeEvent.layout.width)}>
      <ScreenRoot screenHost={host} paseo={{ kind: "sidebar", hostId: host, navigation: props.navigation, active: props.active }}>
        <SidebarInbox {...props} />
      </ScreenRoot>
    </View>
  );
}

function SidebarInbox({ theme, layout, dismiss, openScreen }: PluginSidebarViewProps & { openScreen(input: PluginOpenScreenInput): void }) {
  useRegisterInboxSidebar();
  const opener = useOpener(openScreen);
  function openBoard(params: Record<string, string>) {
    dismiss();
    opener.open(opener.here, { screenId: "board", params });
  }
  return (
    <View testID="multica-sidebar-inbox" style={{ flex: 1 }}>
      {/* Source switching stays in the Inbox; each row shows only when there is a choice to make. */}
      <HostButtons theme={theme} compact />
      <ConnectionSwitcher theme={theme} compact />
      <InboxView theme={theme} compact openScreen={openScreen} beforeOpen={dismiss}
        // A phone's Issues button opens Multica's home (Issues, Projects, Pull requests). Wide layouts
        // keep that navigation beside the workspace, so the sidebar leaves the button out.
        onOpenNavigation={layout.compact ? () => openBoard({ section: "navigation", at: String(Date.now()) }) : undefined}
        onNewIssue={() => openBoard({ section: "board", create: "1" })} />
    </View>
  );
}
