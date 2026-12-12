import type { PluginTheme } from "@getpaseo/plugin";
import type { PluginOpenScreenInput } from "@getpaseo/plugin/client";
import { useContext, useState } from "react";
import { Pressable, Text, View } from "react-native";
import { CHAT_INBOX_PREFIX, CHAT_PANEL_DEFAULTS } from "../shared/contracts";
import { rememberChat } from "./chat-dock-model";
import { ChatHostContext } from "./chat-panel";
import { updateViewSettings } from "./view-prefs";
import { useFilteredInboxRows, useInboxActions, type InboxTab, type TicketRef } from "./inbox-data";
import { useShownHosts } from "./hosts";
import { useShortcut, useShortcutScope } from "./shortcut-runtime";
import { rowKey } from "./inbox-list";
import { InboxList } from "./inbox-list-view";
import { InboxTicket } from "./inbox-ticket";
import { inboxPanes } from "./pane-layout";
import { sourceKey, sourceOf, sourceParams, type Source } from "./source";
import { useOpener } from "./open-on";
import { INBOX_TICKET_SCOPE } from "./ticket-queue";
import { font, radii, space, weight } from "./tokens";
import { paletteOf } from "./palette";
import { ScreenBar } from "./screen-bar";
import { dismissUndoToast } from "./undo-toast";

// Kept while the app runs, so coming back from a ticket screen lands on the same tab.
let rememberedTab: InboxTab = "inbox";

interface InboxViewProps {
  theme: PluginTheme;
  compact: boolean;
  openScreen(input: PluginOpenScreenInput): void;
}

// Wide layouts: the list on the left and the selected ticket on the right. Compact: the list, and a
// tap pushes the ticket screen.
export function InboxView({ theme, compact, openScreen }: InboxViewProps) {
  const colors = paletteOf(theme);
  const [tab, setTabState] = useState<InboxTab>(rememberedTab);
  const [selected, setSelected] = useState<TicketRef | null>(null);
  // Its own width (less the chat panel beside it): two panes, or one (pane-layout.ts, issue #157).
  const [width, setWidth] = useState(0);
  const setTab = (next: InboxTab) => {
    rememberedTab = next;
    setTabState(next);
  };
  // Keyboard (wide): J / K move the selection and the ticket pane follows; Z undoes the last archive,
  // snooze or read toggle and shows that ticket again. The open ticket takes E, H and U.
  const hosts = useShownHosts();
  const opener = useOpener(openScreen);
  // J / K walk the rows the filters show (issue #138).
  const { rows } = useFilteredInboxRows(tab, hosts.shown);
  const { act, undo } = useInboxActions();
  const scope = useShortcutScope("inbox", !compact);
  const selectedRowKey = selected ? rowKey(selected.hostId, selected.issueId, selected.connection) : null;
  // A chat's row goes once its request is answered (issue #106); its pane goes with it.
  const shown = selected?.issueId.startsWith(CHAT_INBOX_PREFIX) && !rows.some((row) => row.key === selectedRowKey) ? null : selected;
  // A chat's row has no ticket to give the inbox to: the list stays.
  const panes = inboxPanes(width, Boolean(shown) && !shown!.issueId.startsWith(CHAT_INBOX_PREFIX));
  const listAlone = !compact && panes.mode === "list";
  // A local chat's row (its agent asks a permission, issue #106) opens that chat in the panel or the
  // sheet, where the permission is answered.
  const chatHost = useContext(ChatHostContext);
  const openChat = (source: Source, chatId: string) => {
    updateViewSettings((current) => ({ ...current, chat: rememberChat(current.chat ?? CHAT_PANEL_DEFAULTS, { source: sourceKey(source), chatId }, null) }));
    chatHost?.openChat();
  };
  const move = (by: number) => {
    if (rows.length === 0) return false;
    const at = selectedRowKey ? rows.findIndex((row) => row.key === selectedRowKey) : -1;
    const next = rows[at < 0 ? 0 : Math.min(rows.length - 1, Math.max(0, at + by))];
    if (next.key === selectedRowKey) return;
    if (next.unread) act(next, "read");
    setSelected({ ...sourceOf(next), issueId: next.issueId });
  };
  useShortcut("inbox.next", () => move(1), { scope });
  useShortcut("inbox.previous", () => move(-1), { scope });
  useShortcut(
    "inbox.undo",
    () => {
      const row = undo();
      if (!row) return false;
      // The toast offered the same Undo; it is done now.
      dismissUndoToast();
      setSelected({ ...sourceOf(row), issueId: row.issueId });
    },
    { scope },
  );
  const list = (
    <InboxList
      theme={theme}
      compact={compact}
      tab={tab}
      onTab={setTab}
      selectedKey={compact || !selected ? null : rowKey(selected.hostId, selected.issueId, selected.connection)}
      chatButton={listAlone}
      onOpen={(row) =>
        row.chatId
          ? (openChat(sourceOf(row), row.chatId), !compact && setSelected({ ...sourceOf(row), issueId: row.issueId }))
          : compact
          ? opener.open(row.hostId, { screenId: "issue", params: { issueId: row.issueId, scope: INBOX_TICKET_SCOPE, ...sourceParams(row), ...(row.identifier ? { identifier: row.identifier } : {}), ...(row.title ? { title: row.title } : {}) } })
          : setSelected({ ...sourceOf(row), issueId: row.issueId })
      }
    />
  );
  if (compact) return <View style={{ flex: 1 }}>{list}</View>;
  return (
    <View style={{ flex: 1, flexDirection: "row", borderTopWidth: 1, borderTopColor: colors.divider }} onLayout={(event) => setWidth(Math.round(event.nativeEvent.layout.width))}>
      {/* The list keeps its place (hidden, not unmounted) while the ticket has the inbox to itself. */}
      <View testID="inbox-list-pane" style={panes.mode === "two" ? { width: panes.listWidth, borderRightWidth: 1, borderRightColor: colors.divider } : panes.mode === "list" ? { flex: 1 } : { display: "none" }}>{list}</View>
      <View testID="inbox-ticket-pane" style={panes.mode === "list" ? { display: "none" } : { flex: 1, minWidth: 0 }}>
        {shown?.issueId.startsWith(CHAT_INBOX_PREFIX) ? (
          <View style={{ flex: 1, backgroundColor: colors.page }}>
            <ScreenBar theme={theme} />
            <View style={{ flex: 1, alignItems: "center", justifyContent: "center", gap: space[3] }}>
              <Text style={{ ...font.body, color: colors.textMuted }}>A chat's agent is waiting for you.</Text>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Open the chat"
                onPress={() => openChat(shown, shown.issueId.slice(CHAT_INBOX_PREFIX.length))}
                style={({ pressed }) => ({ paddingHorizontal: space[3], paddingVertical: space[1.5], borderRadius: radii.md, backgroundColor: pressed ? colors.pressed : colors.primary })}
              >
                <Text style={{ ...font.body, color: colors.primaryText, fontWeight: weight.semibold }}>Open the chat</Text>
              </Pressable>
            </View>
          </View>
        ) : shown ? (
          <InboxTicket
            key={rowKey(shown.hostId, shown.issueId, shown.connection)}
            theme={theme}
            compact={false}
            ticket={shown}
            onSelect={setSelected}
            openScreen={openScreen}
            {...(panes.mode === "ticket" ? { onBack: () => setSelected(null) } : {})}
          />
        ) : (
          <View style={{ flex: 1, backgroundColor: colors.page }}>
            <ScreenBar theme={theme} />
            <View style={{ flex: 1, alignItems: "center", justifyContent: "center" }}>
              <Text style={{ ...font.body, color: colors.textMuted }}>Select a notification to view details</Text>
            </View>
          </View>
        )}
      </View>
    </View>
  );
}
