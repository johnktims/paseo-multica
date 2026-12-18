import type { PluginOpenScreenInput, PluginScreenParams, PluginSidebarViewProps } from "@getpaseo/plugin/client";
import { useMemo, useRef, useState } from "react";
import { InboxView } from "./inbox-view";
import { View } from "react-native";
import { useOwnHostId } from "./host-links";
import { ConnectionSwitcher, HostButtons } from "./nav";
import { ScreenRoot } from "./screen-root";
import { useRegisterInboxSidebar, useSidebarViewPresence } from "./sidebar-presence";
import { SidebarTicketNavigation, useOpener } from "./open-on";
import { SidebarTicket } from "./sidebar-ticket";
import { useShownHosts } from "./hosts";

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

// What the phone's ticket reader shows: a ticket, with a pull request or a followed ticket link on
// top of it. Back takes one off; with none left the Inbox drawer shows again.
export interface ReaderEntry {
  screenId: "issue" | "pr";
  params: PluginScreenParams;
}

const sameTicket = (a: PluginScreenParams, b: PluginScreenParams) =>
  a.issueId === b.issueId && (a.host ?? "") === (b.host ?? "") && (a.connection ?? "") === (b.connection ?? "");

// Where an open from the reader goes. A queue advance (Next, Previous, Active, the Inbox's next row)
// swaps the ticket in place; a followed ticket link or a pull request goes on top; returning to the
// ticket just beneath (a pull request's Back to ticket) takes the top off. Anything else is not the
// reader's: it closes and Paseo opens it.
export function readerAfterOpen(stack: readonly ReaderEntry[], target: string, input: PluginOpenScreenInput, inPlace: boolean): ReaderEntry[] | null {
  const params: PluginScreenParams = { ...(input.params ?? {}), host: input.params?.host ?? target };
  if (input.screenId === "issue" && params.issueId) {
    const entry: ReaderEntry = { screenId: "issue", params };
    const below = stack[stack.length - 2];
    if (inPlace && stack.length) return [...stack.slice(0, -1), entry];
    if (below?.screenId === "issue" && sameTicket(below.params, params)) return stack.slice(0, -1);
    return [...stack, entry];
  }
  if (input.screenId === "pr" && params.repo && params.number) return [...stack, { screenId: "pr", params }];
  return null;
}

function SidebarInbox({ theme, layout, dismiss, openScreen, navigation, active }: PluginSidebarViewProps & { openScreen(input: PluginOpenScreenInput): void }) {
  useRegisterInboxSidebar();
  const opener = useOpener(openScreen);
  const hosts = useShownHosts();
  const [stack, setStack] = useState<ReaderEntry[]>([]);
  const latest = useRef(stack);
  latest.current = stack;
  function openFromTicket(target: string, input: PluginOpenScreenInput, inPlace: boolean) {
    const next = readerAfterOpen(latest.current, target, input, inPlace);
    if (next) {
      setStack(next);
      return;
    }
    setStack([]);
    opener.open(target, input);
    dismiss();
  }
  // Paseo's workspaces, agents and terminals open from the reader as from the drawer: the reader
  // closes and so does the drawer, so the opened one is what shows.
  const readerNavigation = useMemo<PluginSidebarViewProps["navigation"]>(() => {
    const leave = <T,>(go: (ref: T) => void) => (ref: T) => {
      setStack([]);
      dismiss();
      go(ref);
    };
    return {
      openWorkspace: leave((ref) => navigation.openWorkspace(ref)),
      openAgent: leave((ref) => navigation.openAgent(ref)),
      openTerminal: leave((ref) => navigation.openTerminal(ref)),
      openProject: leave((ref) => navigation.openProject(ref)),
    };
  }, [navigation, dismiss]);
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
        presentTicket={layout.compact ? (params) => setStack([{ screenId: "issue", params }]) : undefined}
        // A phone's Issues button opens Multica's home (Issues, Projects, Pull requests). Wide layouts
        // keep that navigation beside the workspace, so the sidebar leaves the button out.
        onOpenNavigation={layout.compact ? () => openBoard({ section: "navigation", at: String(Date.now()) }) : undefined}
        onNewIssue={() => openBoard({ section: "board", create: "1" })} />
      {stack.length > 0 && (
        <SidebarTicketNavigation.Provider value={openFromTicket}>
          <SidebarTicket
            theme={theme}
            layout={{ ...layout, compact: true }}
            host={{ id: opener.here, label: hosts.hostName(opener.here) }}
            stack={stack}
            paseo={{ kind: "sidebar", hostId: opener.here, navigation: readerNavigation, active }}
            onBack={() => setStack((current) => current.slice(0, -1))}
            onClose={() => setStack([])}
            openScreen={(input) => openFromTicket(opener.here, input, false)}
          />
        </SidebarTicketNavigation.Provider>
      )}
    </View>
  );
}
