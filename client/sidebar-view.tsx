import type { PluginOpenScreenInput, PluginScreenParams, PluginSidebarViewProps } from "@getpaseo/plugin/client";
import { useEffect, useMemo, useRef, useState } from "react";
import { InboxView } from "./inbox-view";
import { Pressable, Text, View } from "react-native";
import { Icon } from "@getpaseo/plugin/client/ui";
import { paletteOf } from "./palette";
import { font, heights, iconSize, space, weight } from "./tokens";
import { useOwnBuild, useOwnHostId } from "./host-links";
import { ConnectionSwitcher, HostButtons } from "./nav";
import { ScreenRoot } from "./screen-root";
import { useRegisterInboxSidebar, useSidebarViewPresence, workspaceShowsTicket } from "./sidebar-presence";
import { SidebarTicketNavigation, useOpener } from "./open-on";
import { paramsIdentity, readerAfterOpen, readerAfterShown, readerTicket, type ReaderEntry } from "./reader-stack";
import { SidebarTicket, usePanelSwipe } from "./sidebar-ticket";
import { useShownHosts } from "./hosts";
import { sidebarSearchSession } from "./search-session";
import { useChatHost } from "./chat-panel";
import { sourceParams } from "./source";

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
      {/* On a phone the chat opens as a sheet over the sidebar from Chat among the Inbox actions
          (SWE-2696); the Inbox stays mounted under it. Wide layouts keep the chat beside the workspace. */}
      <ScreenRoot screenHost={host} paseo={{ kind: "sidebar", hostId: host, navigation: props.navigation, active: props.active }}
        chat={props.layout.compact ? { theme: props.theme, compact: true, openScreen: props.openScreen, fab: false } : undefined} linkChips={false}>
        <SidebarInbox {...props} />
      </ScreenRoot>
    </View>
  );
}

function SidebarInbox({ theme, layout, dismiss, openScreen, navigation, active }: PluginSidebarViewProps & { openScreen(input: PluginOpenScreenInput): void }) {
  useRegisterInboxSidebar();
  const opener = useOpener(openScreen);
  const hosts = useShownHosts();
  const [stack, setStack] = useState<ReaderEntry[]>([]);
  const latest = useRef(stack);
  latest.current = stack;
  // The ticket the reader last showed. A swipe left closes Paseo's drawer (Paseo's own gesture), so
  // the plugin puts that ticket in the workspace underneath: the phone then switches between the
  // sidebar's Inbox and the ticket with swipes (client/panel-swipe.ts). Put there by this sidebar
  // and still on screen, a swipe left only closes the drawer onto it; anything the sidebar opens in
  // the workspace meanwhile clears that (Paseo may keep a covered screen mounted).
  const last = useRef<PluginScreenParams | null>(null);
  const shownTicket = readerTicket(stack);
  if (shownTicket) last.current = shownTicket;
  // The identity (host, connection, issue) of the ticket this sidebar last put in the workspace.
  const inWorkspace = useRef<string | null>(null);
  // Resume and a swipe left share this: the last ticket goes in the workspace, pushed again only when
  // it isn't still there, and the drawer closes onto it.
  function resume() {
    const shown = last.current;
    const id = shown ? paramsIdentity(shown, opener.here) : null;
    if (shown && id && !(inWorkspace.current === id && workspaceShowsTicket(id))) {
      inWorkspace.current = id;
      opener.open(shown.host ?? opener.here, { screenId: "issue", params: shown });
    }
    dismiss();
  }
  const swipeOn = usePanelSwipe(-1, resume);
  // A ticket made from the chat sheet opens in the sidebar's reader, as an Inbox row's does.
  const { setTicketOpener } = useChatHost();
  useEffect(() => {
    setTicketOpener((source, issueId) => setStack([{ screenId: "issue", params: { issueId, scope: "all", ...sourceParams(source), host: source.hostId } }]));
    return () => setTicketOpener(null);
  }, [setTicketOpener]);
  function openFromTicket(target: string, input: PluginOpenScreenInput, inPlace: boolean) {
    const next = readerAfterOpen(latest.current, target, input, inPlace);
    if (next) {
      setStack(next);
      return;
    }
    setStack([]);
    inWorkspace.current = null;
    opener.open(target, input);
    dismiss();
  }
  // Paseo's workspaces, agents and terminals open from the reader as from the drawer: the reader
  // closes and so does the drawer, so the opened one is what shows.
  const readerNavigation = useMemo<PluginSidebarViewProps["navigation"]>(() => {
    const leave = <T,>(go: (ref: T) => void) => (ref: T) => {
      setStack([]);
      inWorkspace.current = null;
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
    inWorkspace.current = null;
    opener.open(opener.here, { screenId: "board", params });
  }
  return (
    <View testID="multica-sidebar-inbox" style={{ flex: 1 }} {...(layout.compact ? swipeOn.panHandlers : {})}>
      {/* Source switching stays in the Inbox; each row shows only when there is a choice to make. */}
      <HostButtons theme={theme} compact />
      <ConnectionSwitcher theme={theme} compact />
      <SidebarBuild theme={theme} />
      {layout.compact && last.current ? <ResumeRow theme={theme} ticket={last.current} onResume={resume} /> : null}
      <InboxView theme={theme} compact keyboard={!layout.compact} openScreen={openScreen} beforeOpen={() => {
        inWorkspace.current = null;
        dismiss();
      }}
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
            // Search stays open under a result it opened, so Back returns to it (SWE-2523).
            origin={sidebarSearchSession().open ? "Search" : "Inbox"}
            paseo={{ kind: "sidebar", hostId: opener.here, navigation: readerNavigation, active }}
            onBack={() => setStack((current) => current.slice(0, -1))}
            onClose={() => setStack([])}
            onShown={(index, ticket) => setStack((current) => readerAfterShown(current, index, ticket))}
            openScreen={(input) => openFromTicket(opener.here, input, false)}
          />
        </SidebarTicketNavigation.Provider>
      )}
    </View>
  );
}

function SidebarBuild({ theme }: Pick<PluginSidebarViewProps, "theme">) {
  const { revision, clientCode } = useOwnBuild();
  const details = [revision, clientCode].filter(Boolean).join(" · ");
  const label = details || (clientCode === undefined ? "Loading…" : "Unavailable");
  return (
    <Text selectable testID="multica-sidebar-build" style={{
      ...font.caption, color: paletteOf(theme).textMuted, paddingHorizontal: space[3], paddingVertical: space[1],
    }}>
      {`Build ${label}`}
    </Text>
  );
}

// The visible, keyboard-operable way to do what a swipe left does: put the last ticket back in the
// workspace and close the drawer onto it. Named for the ticket ("Resume LUM-12").
function ResumeRow({ theme, ticket, onResume }: { theme: PluginSidebarViewProps["theme"]; ticket: PluginScreenParams; onResume(): void }) {
  const colors = paletteOf(theme);
  const name = ticket.identifier ?? "ticket";
  return (
    <Pressable accessibilityRole="button" accessibilityLabel={`Resume ${name}`} accessibilityHint="Shows it in the workspace and closes the sidebar" onPress={onResume}
      style={({ pressed }) => ({ minHeight: heights.tap, flexDirection: "row", alignItems: "center", gap: space[2], paddingHorizontal: space[3], borderBottomWidth: 1, borderBottomColor: colors.divider, backgroundColor: pressed ? colors.selected : "transparent" })}>
      <Icon name="ArrowRight" size={iconSize.sm} color={colors.textMuted} />
      <Text numberOfLines={1} style={{ ...font.label, flex: 1, color: colors.text }}>
        Resume <Text style={{ fontWeight: weight.semibold }}>{name}</Text>
        {ticket.title ? <Text style={{ color: colors.textMuted }}>{` · ${ticket.title}`}</Text> : null}
      </Text>
    </Pressable>
  );
}
