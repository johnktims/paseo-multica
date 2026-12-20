// Chat with an agent outside any ticket (issue #100), backed by Multica's own chats. One component,
// ChatHome, shown three ways: a right-hand panel on wide layouts that stays open beside the board or
// a ticket, the same expanded to the whole Multica screen, and a screen of its own on a phone. It has
// the chat list (every shown host's chats merged, newest first) and a conversation, which is drawn
// with the ticket page's pieces: the comment view (avatar, name, time, markdown, "✓ Sent"), the
// comment box with its Enter-to-send and keyboard handling, and the outbox, so a message goes out
// exactly once, in order, with "Sending…", "Waiting to send", Retry, Edit and Discard.
import { countRender } from "./perf";
import { useProgressiveWindow } from "./progressive";
import { offscreenSkip } from "./offscreen";
import type { PluginTheme } from "@getpaseo/plugin";
import { Icon, useToast } from "@getpaseo/plugin/client/ui";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { memo, useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { Pressable, ScrollView, Text, View } from "react-native";
import { Arrive, Fade, isHovered, Shimmer, Spinner, Spokes, useArrivals, useWebHover } from "./motion-views";
import { period } from "./motion";
import { chatArchiveRpc, chatCreateRpc, chatInboxId, chatStopRpc, chatUnsentRpc, usableAgentsRpc, type ChatMessage, type ChatSummary } from "../shared/contracts";
import { TicketPermissions } from "./ticket-permissions";
import { atChatEnd } from "./auto-scroll";
import { Avatar } from "./avatar";
import { choiceLabel, groupChoices } from "./assignee-picker";
import { updateChatPrefs, useChat, useChatLists, useChatPrefs, useMarkRead } from "./chat-data";
import { chatToShow, rememberChat } from "./chat-dock-model";
import { withPage, type ChatPage } from "../shared/chat-page";
import { PageChip } from "./chat-page-chip";
import { draftPageKey, readDraft, ticketDraftPrefix, watchDraft, writeDraft } from "./drafts";
import { dismissUndoToast, showUndoToast } from "./undo-toast";
import { UndoToastRow } from "./inbox-ticket";
import { UnreadBadge, useFabInset } from "./chat-panel";
import { chatGone, messageHint, pendingFor, queuePositions, rowPreview, ticketFromChat, turnLine, type ChatRow } from "./chat-model";
import { CreateTicketDialog } from "./create-ticket";
import { useStored } from "./use-stored";
import { closeNewIssue, useNewIssueOpen } from "./new-issue-draft";
import { Option, Options, useProjects } from "./field-editors";
import { ValueDropdown } from "./value-dropdown";
import { useIsLocal } from "./local";
import { timeAgo } from "./format";
import { HostTag } from "./host-tag";
import { useShownHosts } from "./hosts";
import { KeyboardAwareView } from "./keyboard";
import { HostDownBanner, ListEmpty, ListError, StaleRow } from "./list-state";
import { Modal } from "./modal";
import { chatLane, type OutboxContext } from "./outbox";
import type { StagedFile } from "../shared/contracts";
import { forgetShown, queueComment, restoreDraft, useOutboxEntries, useShownTicket } from "./outbox-store";
import { PendingComment, useRecentlySent } from "./outbox-view";
import { KeyHint } from "./shortcut-runtime";
import { ListSkeleton } from "./skeleton";
import { callOn, keyFor, parseSourceKey, sourceKey, SourceProvider, sourceOf, useRpc, useSource, type Source } from "./source";
import { CommentView } from "./ticket-activity";
import { Composer, type ComposerContext } from "./ticket-composer";
import { useNow } from "./use-now";
import { avatarSize, font, heights, iconSize, panels, radii, space, weight } from "./tokens";
import { paletteOf } from "./palette";
import { useLinkScope } from "./link-chips";
import { chatWebUrl } from "../shared/web-links";
import { canCopy, canShare, COPIED_MS, copy, share, useFlash } from "./share";

// Off screen the browser skips drawing a message (client/offscreen.ts).
const MESSAGE_SKIP = offscreenSkip(96);

export { CHAT_PANEL_WIDTH } from "./chat-panel";

type Mode = "panel" | "full" | "screen";

interface ChatHomeProps {
  theme: PluginTheme;
  compact: boolean;
  mode: Mode;
  // Each new value opens New chat (Mod+Shift+J, the Command Center).
  newRequest?: number;
  // Each new value puts the cursor in the open chat's message box (the panel opened on a wide layout).
  focusRequest?: number;
  // The host of the record the screen shows, whose last chat opens (chat-dock-model.ts); null on a
  // merged view, which opens the last chat used.
  viewHost?: string | null;
  // The ticket or pull request the screen behind the chat shows, offered as context (issue #156).
  page?: ChatPage | null;
  onClose?(): void;
  onExpand?(): void;
  onCollapse?(): void;
  // A ticket made from a chat opens where tickets open.
  onOpenTicket(source: Source, issueId: string): void;
}

// A chat that exists only here until its first message goes out.
interface DraftChat {
  source: Source;
  agentId: string;
  agentName: string;
  projectId: string | null;
  projectName: string | null;
}

export interface PickedAgent {
  agentId: string;
  agentName: string;
  projectId: string | null;
  projectName: string | null;
}

interface OpenChat {
  source: Source;
  chatId: string;
}

export function ChatHome({ theme, compact, mode, newRequest, focusRequest, viewHost = null, page = null, onClose, onExpand, onCollapse, onOpenTicket }: ChatHomeProps) {
  const colors = paletteOf(theme);
  const hosts = useShownHosts();
  const prefs = useChatPrefs();
  const shownKeys = new Set(hosts.shown.map(sourceKey));
  // The chat shown last on this device for the host in view (or the last one used), while its host
  // and connection are still on show.
  const place = chatToShow(prefs, viewHost, shownKeys);
  const current: OpenChat | null = place ? { source: parseSourceKey(place.source), chatId: place.chatId } : null;
  // Both kept outside the component (use-stored.ts), so a rotation that redraws the chat finds the picker
  // open or the chat not made yet where it was (issue #187).
  const [creatingStored, setCreatingStored] = useStored<true>("chat:new-picker");
  const creating = creatingStored === true;
  const setCreating = (open: boolean) => setCreatingStored(open ? true : null);
  // An agent picked in New chat: the chat itself is made when the first message is sent (issue #156).
  const [draftChat, setDraftChat] = useStored<DraftChat>("chat:new-draft");
  // Puts the cursor in the message box of the chat just made from a draft.
  const [madeFocus, setMadeFocus] = useState(0);
  useEffect(() => {
    if (newRequest) setCreating(true);
  }, [newRequest]);

  function openChat(next: OpenChat | null) {
    setDraftChat(null);
    const after = rememberChat(prefs, next ? { source: sourceKey(next.source), chatId: next.chatId } : null, place);
    updateChatPrefs({ last: after.last, byHost: after.byHost });
  }

  const windowButtons = (
    <>
      {mode === "panel" && onExpand ? <HeadButton theme={theme} icon="Maximize2" label="Expand chat" onPress={onExpand} /> : null}
      {mode === "full" && onCollapse ? <HeadButton theme={theme} icon="Minimize2" label="Collapse chat to the side" onPress={onCollapse} /> : null}
      {onClose ? <HeadButton theme={theme} icon="X" label="Close chat" onPress={onClose} /> : null}
    </>
  );

  const body = draftChat ? (
    <SourceProvider key={`draft:${sourceKey(draftChat.source)}:${draftChat.agentId}`} source={draftChat.source}>
      <DraftChatView
        theme={theme}
        compact={compact}
        mode={mode}
        draft={draftChat}
        page={page}
        onBack={() => openChat(null)}
        onNew={() => setCreating(true)}
        windowButtons={windowButtons}
        onCreated={(chat) => {
          setMadeFocus(Date.now());
          openChat({ source: draftChat.source, chatId: chat.id });
        }}
      />
    </SourceProvider>
  ) : current ? (
    <SourceProvider key={`${sourceKey(current.source)}:${current.chatId}`} source={current.source}>
      <ChatConversation theme={theme} compact={compact} mode={mode} chatId={current.chatId} page={page} focusRequest={Math.max(focusRequest ?? 0, madeFocus)} onBack={() => openChat(null)} onNew={() => setCreating(true)} windowButtons={windowButtons} onOpenTicket={onOpenTicket} />
    </SourceProvider>
  ) : (
    <View style={{ flex: 1 }}>
      <Header theme={theme} compact={compact}>
        <Text accessibilityRole="header" numberOfLines={1} style={{ flex: 1, color: colors.text, ...font.heading, fontWeight: weight.semibold }}>
          Chat
        </Text>
        <HeadButton theme={theme} icon="SquarePen" label="New chat" onPress={() => setCreating(true)} hint="chat.new" />
        {windowButtons}
      </Header>
      <ChatList theme={theme} compact={compact} page={page} onOpen={(row) => openChat({ source: sourceOf(row), chatId: row.chat.id })} onNew={() => setCreating(true)} />
      <UndoToastRow theme={theme} compact={compact} onReopen={() => {}} />
    </View>
  );

  return (
    <View style={{ flex: 1, backgroundColor: colors.page }}>
      {body}
      <NewChatDialog
        theme={theme}
        compact={compact}
        open={creating}
        page={page}
        onClose={() => setCreating(false)}
        onPicked={(source, picked) => {
          setCreating(false);
          setDraftChat({ source, ...picked });
        }}
      />
    </View>
  );
}

function Header({ theme, compact, children }: { theme: PluginTheme; compact: boolean; children: ReactNode }) {
  const colors = paletteOf(theme);
  return <View style={{ flexDirection: "row", alignItems: "center", gap: space[1.5], minHeight: 44, paddingHorizontal: compact ? space[3] : space[3], paddingVertical: space[1], borderBottomWidth: 1, borderBottomColor: colors.divider }}>{children}</View>;
}

function HeadButton({ theme, icon, label, onPress, active = false, hint }: { theme: PluginTheme; icon: string; label: string; onPress(): void; active?: boolean; hint?: string }) {
  const colors = paletteOf(theme);
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ selected: active }}
      onPress={onPress}
      // 16 drawn + 2 × 8 padding = 32, and 6 of slop all round makes 44.
      hitSlop={6}
      style={({ pressed }) => ({ flexDirection: "row", alignItems: "center", gap: space[1], padding: space[2], borderRadius: radii.md, backgroundColor: pressed || active ? colors.selected : "transparent" })}
    >
      <Icon name={icon} size={iconSize.md} color={colors.textMuted} />
      {hint ? <KeyHint action={hint} /> : null}
    </Pressable>
  );
}

// --- The list ------------------------------------------------------------------------------------

function ChatList({ theme, compact, page, onOpen, onNew }: { theme: PluginTheme; compact: boolean; page: ChatPage | null; onOpen(row: ChatRow): void; onNew(): void }) {
  const hosts = useShownHosts();
  const lists = useChatLists(hosts.shown, false, true);
  const supportedKeys = new Set(lists.supported.map(sourceKey));
  const fabInset = useFabInset();
  // Rows are memoised (performance round 3): one stable open callback reads the latest onOpen.
  const openRef = useRef(onOpen);
  openRef.current = onOpen;
  const open = useCallback((row: ChatRow) => openRef.current(row), []);
  // Hundreds of chats draw the top of the list first and the rest while idle (client/progressive.ts).
  const shown = useProgressiveWindow(
    lists.rows.map((row) => `${sourceKey(sourceOf(row))}:${row.chat.id}`),
    "start",
    "chat-list",
  );
  return (
    <ScrollView style={{ flex: 1 }} contentContainerStyle={{ paddingTop: space[1.5], paddingBottom: Math.max(space[1.5], fabInset) }}>
      <HostDownBanner theme={theme} onRetry={() => void lists.refetch()} />
      {page && lists.supported.length > 0 ? (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={`New chat about ${page.label}`}
          onPress={onNew}
          style={({ pressed }) => ({ flexDirection: "row", alignItems: "center", gap: space[2], minHeight: compact ? heights.tap : heights.row, marginHorizontal: compact ? 0 : space[2], paddingHorizontal: compact ? space[3] : space[2], borderRadius: compact ? 0 : radii.md, backgroundColor: pressed ? paletteOf(theme).pressed : "transparent" })}
        >
          <Icon name="SquarePen" size={iconSize.md} color={paletteOf(theme).textMuted} />
          <Text numberOfLines={1} style={{ flex: 1, color: paletteOf(theme).text, ...font.body, fontWeight: weight.medium }}>{`New chat about ${page.label}`}</Text>
        </Pressable>
      ) : null}
      {lists.errors.map((error) => (
        <ListError key={error.hostId} theme={theme} message={error.message} where={hosts.multi ? hosts.label(error.hostId) : null} host={hosts.label(error.hostId)} onRetry={() => void lists.refetch()} />
      ))}
      {lists.rows.length === 0 && lists.loading ? <ListSkeleton theme={theme} rows={3} /> : null}
      {lists.rows.length === 0 && !lists.loading && lists.errors.length === 0 ? (
        lists.supported.length === 0 ? (
          <ListEmpty theme={theme} title="Chat isn't available on the hosts on show" hint={lists.reasons[0] ?? "None of their connections has chats."} />
        ) : (
          <ListEmpty theme={theme} title="Ask an agent about anything that isn't a ticket yet." action={{ label: "New chat", onPress: onNew }} />
        )
      ) : null}
      {lists.rows.slice(shown.first, shown.last + 1).map((row) => (
        <StaleRow key={`${sourceKey(sourceOf(row))}:${row.chat.id}`} stale={hosts.isStale(row.hostId) || !supportedKeys.has(sourceKey(sourceOf(row)))}>
          <ChatRowView theme={theme} compact={compact} row={row} hostLabel={hosts.multi ? hosts.label(row.hostId) : null} onOpen={open} />
        </StaleRow>
      ))}
      {lists.supported.length > 0 ? lists.rows.length > 0 ? <ArchivedChats theme={theme} compact={compact} onOpen={onOpen} /> : lists.loading ? null : <ArchivedChatsIfAny theme={theme} compact={compact} onOpen={onOpen} /> : null}
    </ScrollView>
  );
}

// With no active chat the fold is only worth showing when something is archived.
function ArchivedChatsIfAny(props: { theme: PluginTheme; compact: boolean; onOpen(row: ChatRow): void }) {
  const hosts = useShownHosts();
  const archived = useChatLists(hosts.shown, true);
  return archived.rows.length > 0 ? <ArchivedChats {...props} /> : null;
}

// Archived chats, folded away under the list: an archived chat opens read only, with Restore.
function ArchivedChats({ theme, compact, onOpen }: { theme: PluginTheme; compact: boolean; onOpen(row: ChatRow): void }) {
  const colors = paletteOf(theme);
  const [open, setOpen] = useState(false);
  return (
    <View style={{ marginTop: space[2] }}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={open ? "Hide archived chats" : "Show archived chats"}
        accessibilityState={{ expanded: open }}
        onPress={() => setOpen(!open)}
        style={({ pressed }) => ({ flexDirection: "row", alignItems: "center", gap: space[1.5], minHeight: compact ? heights.tap : heights.groupHeader, paddingHorizontal: compact ? space[3] : space[4], backgroundColor: pressed ? colors.pressed : "transparent" })}
      >
        <Icon name={open ? "ChevronDown" : "ChevronRight"} size={iconSize.sm} color={colors.textMuted} />
        <Text style={{ color: colors.textMuted, ...font.caption, fontWeight: weight.medium }}>Archived chats</Text>
      </Pressable>
      {open ? <ArchivedRows theme={theme} compact={compact} onOpen={onOpen} /> : null}
    </View>
  );
}

function ArchivedRows({ theme, compact, onOpen }: { theme: PluginTheme; compact: boolean; onOpen(row: ChatRow): void }) {
  const hosts = useShownHosts();
  const lists = useChatLists(hosts.shown, true);
  if (lists.rows.length === 0) {
    return lists.loading ? <ListSkeleton theme={theme} rows={2} /> : <Text style={{ color: paletteOf(theme).textMuted, ...font.label, paddingHorizontal: compact ? space[3] : space[4], paddingVertical: space[2] }}>No archived chats.</Text>;
  }
  return (
    <>
      {lists.rows.map((row) => (
        <ChatRowView key={`${sourceKey(sourceOf(row))}:${row.chat.id}`} theme={theme} compact={compact} row={row} hostLabel={hosts.multi ? hosts.label(row.hostId) : null} onOpen={onOpen} />
      ))}
    </>
  );
}

type ChatRowProps = { theme: PluginTheme; compact: boolean; row: ChatRow; hostLabel: string | null; onOpen(row: ChatRow): void };

// A row draws again only when its chat (or where it comes from) changes, not when the list does.
const ChatRowView = memo(ChatRowBody, (a, b) => a.theme === b.theme && a.compact === b.compact && a.hostLabel === b.hostLabel && a.onOpen === b.onOpen && a.row.chat === b.row.chat && a.row.hostId === b.row.hostId && a.row.connection === b.row.connection);

function ChatRowBody({ theme, compact, row, hostLabel, onOpen }: ChatRowProps) {
  const onPress = () => onOpen(row);
  countRender("ChatRow");
  const colors = paletteOf(theme);
  const hover = useWebHover();
  const { chat } = row;
  const failedHere = useOutboxEntries().some((entry) => entry.source === sourceKey(sourceOf(row)) && entry.issueId === chatLane(chat.id) && entry.status === "failed");
  const unread = chat.unread > 0;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`Chat ${chat.title} with ${chat.agentName}${unread ? `, ${chat.unread} unread` : ""}${chat.replying ? ", replying" : ""}`}
      onPress={onPress}
      // Multica's chat rows: 56 high, a 32 px avatar, the title 14/20 and a 12/16 line under it.
      style={(state) => ({ flexDirection: "row", alignItems: "center", gap: space[3], minHeight: heights.chatRow, paddingHorizontal: space[2], paddingVertical: space[1.5], marginHorizontal: compact ? 0 : space[2], borderRadius: compact ? 0 : radii.md, backgroundColor: state.pressed ? colors.pressed : isHovered(state) ? colors.hover : "transparent", ...hover })}
    >
      <Avatar theme={theme} name={chat.agentName} emoji={chat.agentEmoji} agent size={avatarSize.lg} />
      <View style={{ flex: 1, minWidth: 0, gap: space[0.5] }}>
        <View style={{ flexDirection: "row", alignItems: "center", gap: space[1.5] }}>
          {unread ? <View style={{ width: 6, height: 6, borderRadius: radii.xs, backgroundColor: colors.unread }} /> : null}
          <Text numberOfLines={1} style={{ flex: 1, color: unread ? colors.text : colors.text, ...font.body, fontWeight: unread ? weight.semibold : weight.medium }}>
            {chat.title}
          </Text>
          <Text style={{ color: colors.textFaint, ...font.micro }}>{chat.updatedAt ? timeAgo(chat.updatedAt) : ""}</Text>
        </View>
        <View style={{ flexDirection: "row", alignItems: "center", gap: space[1.5] }}>
          {chat.replying ? <Spinner size={iconSize.xs} color={colors.textMuted} ms={period.spinChat} /> : null}
          {failedHere ? <Icon name="CircleAlert" size={iconSize.xs} color={colors.danger} /> : null}
          {/* Multica's second line: the agent, then the last message. */}
          <Text numberOfLines={1} style={{ flexShrink: 0, maxWidth: "40%", color: colors.textMuted, ...font.caption, fontWeight: weight.medium }}>
            {chat.agentName}
          </Text>
          <Text numberOfLines={1} style={{ flex: 1, color: failedHere ? colors.danger : colors.textMuted, ...font.caption }}>
            {"· "}
            {failedHere ? "A message wasn't sent" : rowPreview(chat)}
          </Text>
          {hostLabel ? <HostTag theme={theme} label={hostLabel} hostId={row.hostId} /> : null}
          {unread ? <UnreadBadge theme={theme} count={chat.unread} /> : null}
        </View>
      </View>
    </Pressable>
  );
}

// --- New chat ------------------------------------------------------------------------------------

function NewChatDialog({ theme, compact, open, page, onClose, onPicked }: { theme: PluginTheme; compact: boolean; open: boolean; page: ChatPage | null; onClose(): void; onPicked(source: Source, picked: PickedAgent): void }) {
  const hosts = useShownHosts();
  const lists = useChatLists(hosts.shown);
  const choices = lists.supported;
  const [picked, setPicked] = useState<Source | null>(null);
  useEffect(() => {
    if (!open) setPicked(null);
  }, [open]);
  const source = picked ?? (choices.length === 1 ? choices[0]! : null);
  const colors = paletteOf(theme);
  return (
    <Modal title={source && hosts.multi ? `New chat on ${hosts.label(source.hostId)}` : page ? `New chat about ${page.label}` : "New chat"} open={open} onOpenChange={(next) => !next && onClose()}>
      <Modal.Content style={{ backgroundColor: colors.dialog }}>
        {!open ? null : source ? (
          <SourceProvider source={source}>
            <AgentChoices key={sourceKey(source)} theme={theme} compact={compact} onPicked={(picked) => onPicked(source, picked)} />
          </SourceProvider>
        ) : choices.length === 0 ? (
          <Text style={{ ...font.body, color: colors.textMuted }}>{lists.loading ? "Loading…" : (lists.reasons[0] ?? "None of the hosts on show has chats.")}</Text>
        ) : (
          <View style={{ gap: space[1] }}>
            <Text style={{ color: colors.textMuted, ...font.label }}>Which host?</Text>
            {choices.map((choice) => (
              <Pressable
                key={sourceKey(choice)}
                accessibilityRole="button"
                accessibilityLabel={`New chat on ${hosts.label(choice.hostId)}`}
                onPress={() => setPicked(choice)}
                style={{ paddingVertical: space[3], paddingHorizontal: space[1], borderBottomWidth: 1, borderBottomColor: colors.divider }}
              >
                <Text style={{ color: colors.text, ...font.body }}>{hosts.label(choice.hostId)}</Text>
              </Pressable>
            ))}
          </View>
        )}
      </Modal.Content>
    </Modal>
  );
}

// The agents you can invoke, as the new-ticket form's assignee picker lists them (on a local
// connection each provider's models under its name). On a local connection (issue #106) the agent
// works in a scratch folder of the plugin's unless you pick a project, where it works in the
// project's own folder.
function AgentChoices({ theme, compact, onPicked }: { theme: PluginTheme; compact: boolean; onPicked(picked: PickedAgent): void }) {
  const source = useSource();
  const colors = paletteOf(theme);
  const listAgents = useRpc(usableAgentsRpc);
  const agents = useQuery({ queryKey: keyFor(source, "usable-agents"), queryFn: () => listAgents({}), staleTime: 5 * 60_000 });
  const local = useIsLocal();
  const projects = useProjects();
  const [projectId, setProjectId] = useState<string | null>(null);
  const [choosingAgent, setChoosingAgent] = useState(false);
  if (agents.error) return <Text style={{ ...font.body, color: colors.danger }}>{`Couldn't load the agents: ${agents.error.message}`}</Text>;
  if (!agents.data) return <Spinner size={iconSize.md} color={colors.textMuted} />;
  return (
    <View style={{ gap: space[2.5] }}>
      {local ? (
        <View style={{ gap: space[1] }}>
          <Text style={{ color: colors.textMuted, ...font.caption, fontWeight: weight.semibold }}>Works in</Text>
          <Options>
            <Option theme={theme} label="Scratch folder" accessibilityLabel="Work in a scratch folder" selected={projectId === null} onPress={() => setProjectId(null)} />
            {projects.map((project) => (
              <Option key={project.id} theme={theme} label={project.title} accessibilityLabel={`Work in ${project.title}`} selected={projectId === project.id} onPress={() => setProjectId(project.id)} />
            ))}
          </Options>
          <Text style={{ color: colors.textMuted, ...font.caption }}>
            {projectId ? "The agent works in the project's own folder (no worktree), so it can read and change it." : "A folder of the plugin's own, so the agent can't change a project by surprise."}
          </Text>
        </View>
      ) : null}
      {!compact && <Text style={{ color: colors.textMuted, ...font.label }}>Chat with which agent? It answers each message you send, one after another.</Text>}
      {agents.data.length === 0 ? (
        <Text style={{ ...font.body, color: colors.textMuted }}>{local ? "No agent providers are on for this host. Turn one on in Paseo's Settings → Providers." : "No agents you can invoke here."}</Text>
      ) : null}
      {compact && agents.data.length > 0 && (
        <View style={{ flexDirection: "row" }}>
          <ValueDropdown theme={theme} icon="Bot" accessibilityLabel="Choose chat agent" value="Choose an agent" open={choosingAgent} compact onPress={() => setChoosingAgent(!choosingAgent)} />
        </View>
      )}
      {(!compact || choosingAgent) && groupChoices(agents.data).map(({ group, items }) => (
        <View key={group ?? ""} style={{ gap: space[1] }}>
          {group ? <Text style={{ color: colors.textMuted, ...font.caption, fontWeight: weight.semibold }}>{group}</Text> : null}
          <Options>
            {items.map((agent) => (
              <Option key={agent.id} theme={theme} label={agent.name} selected={false} compact={compact} accessibilityLabel={`Chat with ${choiceLabel(agent)}`} onPress={() => onPicked({ agentId: agent.id, agentName: agent.name, projectId: local ? projectId : null, projectName: local ? (projects.find((project) => project.id === projectId)?.title ?? null) : null })} />
            ))}
          </Options>
        </View>
      ))}
    </View>
  );
}

// --- The page as context (issue #156) ------------------------------------------------------------

// Which pages were taken off a message (or went with one) in each chat, so a page is never put
// back on its own. Kept for the session, beyond the chat's screen coming and going.
const declined = new Map<string, Set<string>>();
const pageKey = (page: ChatPage) => `${page.source}:${page.kind}:${page.id}`;

// The composer's context for the page behind the chat: its chip, what it adds to the message, and
// its use. `chatKey` names the chat (or its draft), `draftKey` its composer's draft. A message put
// back by the outbox's Edit brings the page it went with (issue #157), shown attached in place of the
// page behind the chat until it goes again or is taken off.
function usePageContext(theme: PluginTheme, behind: ChatPage | null, chatKey: string, draftKey: string): ComposerContext | null {
  const source = useSource();
  const local = useIsLocal();
  const [, bump] = useState(0);
  const restoredKey = draftPageKey(draftKey);
  const [restored, setRestored] = useState<ChatPage | null>(() => readDraft<ChatPage>(restoredKey) ?? null);
  useEffect(() => {
    setRestored(readDraft<ChatPage>(restoredKey) ?? null);
    return watchDraft(restoredKey, (value) => setRestored((value as ChatPage | null | undefined) ?? null));
  }, [restoredKey]);
  const page = restored ?? behind;
  if (!page) return null;
  const key = pageKey(page);
  const attached = restored ? true : !declined.get(chatKey)?.has(key);
  const set = (on: boolean) => {
    const pages = declined.get(chatKey) ?? new Set<string>();
    if (on) pages.delete(key);
    else pages.add(key);
    declined.set(chatKey, pages);
    if (!on && restored) writeDraft(restoredKey, null);
    bump((n) => n + 1);
  };
  return {
    page,
    chip: <PageChip theme={theme} page={page} attached={attached} onRemove={() => set(false)} onAdd={() => set(true)} />,
    wrap: (content) => withPage(content, page, { source: sourceKey(source), local }),
    active: attached,
    // It goes with this message only; the next starts without it (Multica's composer does the same).
    used: () => set(false),
  };
}

// --- One chat ------------------------------------------------------------------------------------

interface ConversationProps {
  theme: PluginTheme;
  compact: boolean;
  mode: Mode;
  chatId: string;
  page: ChatPage | null;
  focusRequest?: number;
  onBack(): void;
  onNew(): void;
  windowButtons: ReactNode;
  onOpenTicket(source: Source, issueId: string): void;
}

function ChatConversation({ theme, compact, mode, chatId, page, focusRequest, onBack, onNew, windowButtons, onOpenTicket }: ConversationProps) {
  countRender("ChatConversation");
  const colors = paletteOf(theme);
  const source = useSource();
  const hosts = useShownHosts();
  const toast = useToast();
  const queryClient = useQueryClient();
  const lane = chatLane(chatId);
  const outbox = useOutboxEntries();
  const mine = outbox.filter((entry) => entry.source === sourceKey(source) && entry.issueId === lane);
  const busy = mine.some((entry) => entry.status === "queued" || entry.status === "sending");
  const query = useChat(chatId, busy);
  const data = query.data;
  const known = new Set((data?.messages ?? []).map((message) => message.id));
  const pending = pendingFor(outbox, sourceKey(source), chatId, known);
  const sent = useRecentlySent(mine);
  // A reply that comes in while the chat is open fades and rises into place (issue #104).
  const arrivedMessages = useArrivals((data?.messages ?? []).map((message) => message.id), Boolean(data), chatId);
  useShownTicket(`${sourceKey(source)}:${lane}`);
  useMarkRead(chatId, data?.chat.unread);
  // A sent message the chat now shows is drawn as itself and leaves the outbox.
  const shownSent = mine.some((entry) => entry.status === "sent" && known.has(entry.commentId ?? ""));
  useEffect(() => {
    if (shownSent) forgetShown(known);
  }, [shownSent, query.dataUpdatedAt]);
  // A chat that is gone (deleted, or the one remembered here no longer exists): back to the list.
  const gone = Boolean(query.error && !data && chatGone(query.error.message));
  useEffect(() => {
    if (!gone) return;
    toast.show("That chat isn't there any more.");
    onBack();
  }, [gone]);
  const now = useNow(Boolean(data?.turn));
  // A long chat draws its newest messages first and the older ones above them while idle
  // (client/progressive.ts).
  const shown = useProgressiveWindow((data?.messages ?? []).map((message) => message.id), "end", chatId);
  const [menuOpen, setMenuOpen] = useState(false);
  const [confirmText, setConfirmText] = useState("");
  const linkScope = useLinkScope(source);
  // Make this a ticket: open or not is kept outside the component (new-issue-draft.ts), so a layout
  // flip that redraws the chat finds the form where it was.
  const ticketSite = `chat:${sourceKey(source)}:${chatId}`;
  const [ticketOpen, openTicketForm] = useNewIssueOpen<null>(ticketSite);
  const ticketing = ticketOpen !== null;
  const setTicketing = (next: boolean) => (next ? openTicketForm(ticketSite, null) : closeNewIssue(ticketSite));

  // Follows the newest message, unless you scrolled up to read.
  const scrollRef = useRef<ScrollView>(null);
  const fabInset = useFabInset();
  const atEnd = useRef(true);
  const lastY = useRef(0);
  const scrolled = useRef(false);

  // Stop (local connections, issue #106): ends the agent's reply; messages waiting behind it go on.
  const stop = useMutation({
    mutationFn: () => callOn(source, chatStopRpc, { chatId }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: keyFor(source, "chat", chatId) });
      void queryClient.invalidateQueries({ queryKey: keyFor(source, "chats") });
    },
    onError: (error: Error) => toast.error(`Couldn't stop the reply: ${error.message}`),
  });

  const archive = useMutation({
    mutationFn: (archived: boolean) => callOn(source, chatArchiveRpc, { chatId, archived }),
    onSuccess: (_result, archived) => {
      void queryClient.invalidateQueries({ queryKey: keyFor(source, "chats") });
      void queryClient.invalidateQueries({ queryKey: keyFor(source, "chat", chatId) });
      if (!archived) return void toast.show("Chat restored.");
      // As in the inbox: ten seconds of Undo, on the list you land on.
      showUndoToast("Chat archived.", () => {
        void callOn(source, chatArchiveRpc, { chatId, archived: false }).then(
          () => void queryClient.invalidateQueries({ queryKey: keyFor(source, "chats") }),
          (error: Error) => toast.error(`Couldn't restore the chat: ${error.message}`),
        );
      });
      onBack();
    },
    onError: (error: Error, archived: boolean) => toast.error(`Couldn't ${archived ? "archive" : "restore"} the chat: ${error.message}`),
  });

  const pageContext = usePageContext(theme, page, `${sourceKey(source)}:${chatId}`, ticketDraftPrefix(sourceKey(source), lane));
  const chat = data?.chat;
  const agentName = chat?.agentName ?? "the agent";
  const positions = queuePositions(data?.messages ?? []);
  // Copy link and, on a phone, Share… (issue #127): Multica's own address for the chat.
  const chatUrl = chatWebUrl(linkScope, chatId);
  const confirm = useFlash();
  const menu: { label: string; onPress(): void; run?(): Promise<string | null> }[] = chat
    ? [
        ...(chatUrl && canCopy ? [{ label: "Copy link", onPress: () => {}, run: async () => ((await copy(chatUrl)) ? "Link copied" : "Couldn't copy") }] : []),
        ...(chatUrl && compact && canShare ? [{ label: "Share…", onPress: () => {}, run: async () => ((await share(chat.title ?? `Chat with ${chat.agentName}`, chatUrl)) ? null : "Couldn't share") }] : []),
        { label: "Make this a ticket", onPress: () => setTicketing(true) },
        chat.archived ? { label: "Restore chat", onPress: () => archive.mutate(false) } : { label: "Archive chat", onPress: () => archive.mutate(true) },
      ]
    : [];

  const header = (
    <>
      <Header theme={theme} compact={compact}>
        <HeadButton theme={theme} icon="ArrowLeft" label="All chats" onPress={onBack} />
        {chat ? <Avatar theme={theme} name={chat.agentName} emoji={chat.agentEmoji} agent size={22} /> : null}
        <View style={{ flex: 1, minWidth: 0 }}>
          <Text accessibilityRole="header" numberOfLines={1} style={{ color: colors.text, ...font.body, fontWeight: weight.semibold }}>
            {chat?.title ?? "Chat"}
          </Text>
          <View style={{ flexDirection: "row", alignItems: "center", gap: space[1.5] }}>
            <Text numberOfLines={1} style={{ color: colors.textMuted, ...font.caption }}>
              {chat ? `with ${chat.agentName}${chat.projectName ? ` · in ${chat.projectName}` : ""}${chat.archived ? " · archived" : ""}` : ""}
            </Text>
            {hosts.multi ? <HostTag theme={theme} label={hosts.label(source.hostId)} hostId={source.hostId} /> : null}
          </View>
        </View>
        <HeadButton theme={theme} icon="SquarePen" label="New chat" onPress={onNew} />
        {menu.length ? <HeadButton theme={theme} icon="Ellipsis" label="More actions" active={menuOpen} onPress={() => setMenuOpen(!menuOpen)} /> : null}
        {windowButtons}
      </Header>
      {menuOpen ? (
        <View style={{ flexDirection: "row", flexWrap: "wrap", gap: space[1.5], justifyContent: "flex-end", paddingHorizontal: space[3], paddingVertical: space[2], borderBottomWidth: 1, borderBottomColor: colors.divider }}>
          {menu.map((item) => (
            <Pressable
              key={item.label}
              accessibilityRole="button"
              accessibilityLabel={item.label}
              onPress={() => {
                if (!item.run) {
                  setMenuOpen(false);
                  return item.onPress();
                }
                // A copy confirms in place of the item (it covers nothing), then the row closes.
                void item.run().then((text) => {
                  if (!text) return setMenuOpen(false);
                  setConfirmText(text);
                  confirm.flash(item.label);
                  setTimeout(() => setMenuOpen(false), COPIED_MS);
                });
              }}
              hitSlop={4}
              style={({ pressed }) => ({ flexDirection: "row", alignItems: "center", gap: space[1.5], minHeight: compact ? 36 : undefined, justifyContent: "center", paddingHorizontal: space[3], paddingVertical: space[1.5], borderRadius: radii.md, borderWidth: 1, borderColor: colors.border, backgroundColor: pressed ? colors.pressed : colors.surface })}
            >
              {confirm.shown === item.label ? <Icon name="Check" size={iconSize.sm} color={colors.checkMark} /> : null}
              <Text style={{ color: colors.text, ...font.label }}>{confirm.shown === item.label ? confirmText : item.label}</Text>
            </Pressable>
          ))}
        </View>
      ) : null}
    </>
  );

  let body: ReactNode;
  if (query.error && !data) {
    body = <ListError theme={theme} message={query.error.message} host={hosts.label(source.hostId)} onRetry={() => void query.refetch()} />;
  } else if (!data) {
    body = <ListSkeleton theme={theme} rows={3} />;
  } else {
    body = (
      <View style={{ gap: space[4] }}>
        {data.messages.length === 0 && pending.length === 0 ? (
          <Text style={{ ...font.body, color: colors.textMuted, textAlign: "center", paddingVertical: space[6] }}>{`Ask ${agentName} anything. Each message gets its own reply.`}</Text>
        ) : null}
        {data.messages.slice(shown.first, shown.last + 1).map((message) => (
          <Arrive key={message.id} style={MESSAGE_SKIP} animate={arrivedMessages.has(message.id) && !sent.has(message.id)}>
            <MessageView theme={theme} message={message} chat={data.chat} hint={messageHint(message, agentName, positions.get(message.id) ?? 1)} justSent={sent.has(message.id)} now={now} />
          </Arrive>
        ))}
        {data.turn ? (
          <Fade show appear>
            <TurnRow
              theme={theme}
              chat={data.chat}
              line={turnLine(agentName, data.turn, now)}
              stop={data.stop && data.turn.state === "running" && !data.chat.archived ? { reason: data.stop.available ? null : data.stop.reason, pending: stop.isPending, onPress: () => stop.mutate() } : null}
            />
          </Fade>
        ) : null}
        {pending.map((entry) => (
          <PendingComment key={entry.id} theme={theme} entry={entry} all={outbox} small={false} />
        ))}
      </View>
    );
  }

  // A permission the agent waits on (local connections): answered here or from its inbox row.
  const permissions = data?.permissions?.length ? (
    <View style={{ paddingHorizontal: compact ? space[2] : space[3], paddingTop: space[2] }}>
      <TicketPermissions theme={theme} compact={compact} issueId={chatInboxId(chatId)} permissions={data.permissions} />
    </View>
  ) : null;

  const composer = chat?.archived ? (
    <View style={{ flexDirection: "row", alignItems: "center", gap: space[2], padding: space[3] }}>
      <Text style={{ flex: 1, color: colors.textMuted, ...font.label }}>This chat is archived. Restore it to keep chatting.</Text>
      <Pressable accessibilityRole="button" accessibilityLabel="Restore chat" onPress={() => archive.mutate(false)} hitSlop={6} style={{ paddingHorizontal: space[3], paddingVertical: space[1.5], borderRadius: radii.md, backgroundColor: colors.primary }}>
        <Text style={{ ...font.body, color: colors.primaryText, fontWeight: weight.semibold }}>Restore</Text>
      </Pressable>
    </View>
  ) : (
    <View style={{ paddingHorizontal: compact ? space[2] : space[3], paddingTop: space[2], paddingBottom: compact ? space[2] : space[3] }}>
      <Composer
        theme={theme}
        issueId={lane}
        identifier={chat?.agentName ?? null}
        parentId={null}
        agents={[]}
        placeholder={`Message ${agentName}…`}
        accessibilityLabel="Message"
        sendLabel="Send message"
        focusRequest={focusRequest}
        context={pageContext}
        onQueued={() => {
          atEnd.current = true;
        }}
      />
    </View>
  );

  return (
    <KeyboardAwareView style={{ flex: 1, backgroundColor: colors.page }}>
      {header}
      <ScrollView
        ref={scrollRef}
        style={{ flex: 1 }}
        contentContainerStyle={{ paddingHorizontal: compact ? space[3] : space[4], paddingTop: space[4], paddingBottom: Math.max(space[4], fabInset), width: "100%", maxWidth: mode === "full" && !compact ? panels.chat : undefined, alignSelf: "center" }}
        // Every scroll event: a throttled one can drop the last of a burst (a clamp, then the scroll
        // to the end), which would leave "at the end" wrong.
        scrollEventThrottle={16}
        onScroll={(event) => {
          const { contentOffset, contentSize, layoutMeasurement } = event.nativeEvent;
          const y = contentOffset.y;
          atEnd.current = atChatEnd({ atEnd: atEnd.current, y: lastY.current }, { y, distance: contentSize.height - y - layoutMeasurement.height });
          lastY.current = y;
        }}
        // A drag of yours (a phone) stops the following before its first scroll event.
        onScrollBeginDrag={() => (atEnd.current = false)}
        onContentSizeChange={() => {
          // Opens at the newest message; after that follows it only while you're at the end. Not
          // animated: an animation's scroll events land short of the end and would stop the following.
          if (!scrolled.current || atEnd.current) {
            scrollRef.current?.scrollToEnd({ animated: false });
            if (data) scrolled.current = true;
          }
        }}
      >
        {body}
      </ScrollView>
      <View style={{ borderTopWidth: 1, borderTopColor: colors.divider }}>
        {permissions}
        {composer}
      </View>
      {ticketing && chat && data ? (
        <CreateTicketDialog
          theme={theme}
          compact={compact}
          open
          slot={ticketSite}
          restored={ticketOpen?.restored ?? false}
          project={chat.projectId ? { id: chat.projectId, label: chat.projectName ?? "Project" } : null}
          prefill={ticketFromChat(chat, data.messages)}
          opensHere={(target) => sourceKey(target) === sourceKey(source)}
          onClose={() => setTicketing(false)}
          onCreated={(issueId, made) => onOpenTicket(made, issueId)}
        />
      ) : null}
    </KeyboardAwareView>
  );
}

// A chat that isn't made yet (issue #156): the agent picked in New chat, an empty conversation and the
// message box. The chat is created when the first message is sent, and that message goes out through
// the outbox like any other, so an abandoned try leaves nothing behind.
function DraftChatView({ theme, compact, mode, draft, page, onBack, onNew, windowButtons, onCreated }: { theme: PluginTheme; compact: boolean; mode: Mode; draft: DraftChat; page: ChatPage | null; onBack(): void; onNew(): void; windowButtons: ReactNode; onCreated(chat: ChatSummary): void }) {
  const colors = paletteOf(theme);
  const source = useSource();
  const toast = useToast();
  const queryClient = useQueryClient();
  const hosts = useShownHosts();
  const create = useRpc(chatCreateRpc);
  const [starting, setStarting] = useState(false);
  const [focus] = useState(() => Date.now());
  const draftKey = `${sourceKey(source)}:draft:${draft.agentId}`;
  const sourceId = sourceKey(source);
  const pageContext = usePageContext(theme, page, draftKey, ticketDraftPrefix(sourceId, chatLane(`new:${draft.agentId}`)));
  const submit = (content: string, restore: () => void, context: OutboxContext | null, files: StagedFile[]) => {
    setStarting(true);
    create({ agentId: draft.agentId, ...(draft.projectId ? { projectId: draft.projectId } : {}) }).then(
      (chat) => {
        // The page that went with the message stays off this chat's next ones.
        const used = declined.get(draftKey);
        if (used) declined.set(`${sourceId}:${chat.id}`, new Set(used));
        declined.delete(draftKey);
        queueComment({ source: sourceId, issueId: chatLane(chat.id), identifier: chat.agentName, parentId: null, content, draftKey: ticketDraftPrefix(sourceId, chatLane(chat.id)), context, files });
        void queryClient.invalidateQueries({ queryKey: keyFor(source, "chats") });
        onCreated(chat);
      },
      (error: Error) => {
        // Nothing was made or sent: the text is back in the box, and the page back on it.
        const pages = declined.get(draftKey);
        if (page) pages?.delete(pageKey(page));
        setStarting(false);
        restore();
        toast.error(`Couldn't start the chat: ${error.message}`);
      },
    );
  };
  return (
    <KeyboardAwareView style={{ flex: 1, backgroundColor: colors.page }}>
      <Header theme={theme} compact={compact}>
        <HeadButton theme={theme} icon="ArrowLeft" label="All chats" onPress={onBack} />
        <Avatar theme={theme} name={draft.agentName} agent size={22} />
        <View style={{ flex: 1, minWidth: 0 }}>
          <Text accessibilityRole="header" numberOfLines={1} style={{ color: colors.text, ...font.body, fontWeight: weight.semibold }}>
            New chat
          </Text>
          <View style={{ flexDirection: "row", alignItems: "center", gap: space[1.5] }}>
            <Text numberOfLines={1} style={{ color: colors.textMuted, ...font.caption }}>{`with ${draft.agentName}${draft.projectName ? ` · in ${draft.projectName}` : ""}`}</Text>
            {hosts.multi ? <HostTag theme={theme} label={hosts.label(source.hostId)} hostId={source.hostId} /> : null}
          </View>
        </View>
        <HeadButton theme={theme} icon="SquarePen" label="New chat" onPress={onNew} />
        {windowButtons}
      </Header>
      <ScrollView style={{ flex: 1 }} contentContainerStyle={{ paddingHorizontal: compact ? space[3] : space[4], paddingTop: space[4], width: "100%", maxWidth: mode === "full" && !compact ? panels.chat : undefined, alignSelf: "center" }} keyboardShouldPersistTaps="handled">
        <Text style={{ ...font.body, color: colors.textMuted, textAlign: "center", paddingVertical: space[6] }}>{starting ? "Starting…" : `Ask ${draft.agentName} anything. Each message gets its own reply.`}</Text>
      </ScrollView>
      <View style={{ borderTopWidth: 1, borderTopColor: colors.divider }}>
        <View style={{ paddingHorizontal: compact ? space[2] : space[3], paddingTop: space[2], paddingBottom: compact ? space[2] : space[3] }}>
          <Composer theme={theme} issueId={chatLane(`new:${draft.agentId}`)} identifier={draft.agentName} parentId={null} agents={[]} placeholder={`Message ${draft.agentName}…`} accessibilityLabel="Message" sendLabel="Send message" focusRequest={focus} context={pageContext} submit={submit} />
        </View>
      </View>
    </KeyboardAwareView>
  );
}

type MessageViewProps = { theme: PluginTheme; message: ChatMessage; chat: ChatSummary; hint: string | null; justSent: boolean; now: number };

// A message draws again only when it, its hint or the minute its time reads changes, not when the
// chat's summary does (each reply changes it) or a second ticks while a reply is coming.
const MessageView = memo(MessageViewBody, (a, b) =>
  a.theme === b.theme &&
  a.message === b.message &&
  a.hint === b.hint &&
  a.justSent === b.justSent &&
  a.chat.agentName === b.chat.agentName &&
  a.chat.agentEmoji === b.chat.agentEmoji &&
  timeAgo(a.message.at, { now: a.now, ago: true }) === timeAgo(b.message.at, { now: b.now, ago: true }),
);

function MessageViewBody({ theme, message, chat, hint, justSent, now }: MessageViewProps) {
  countRender("ChatMessage");
  const colors = paletteOf(theme);
  const comment = { id: message.id, authorName: message.fromAgent ? chat.agentName : "You", authorIsAgent: message.fromAgent, content: message.content, files: message.files, createdAt: message.at };
  return (
    <View accessibilityLabel={message.queued ? "Your message, queued" : undefined} style={{ opacity: message.queued ? 0.75 : 1 }}>
      <CommentView theme={theme} comment={comment} now={now} highlighted={false} small={false} hint={hint} justSent={justSent} emoji={message.fromAgent ? chat.agentEmoji : null} />
      {message.failure && !message.fromAgent ? (
        <UnsentMessage theme={theme} chatId={chat.id} message={message} />
      ) : message.failure ? (
        <View accessibilityLabel={`The reply failed: ${message.failure}`} style={{ flexDirection: "row", alignItems: "center", gap: space[1.5], marginLeft: avatarSize.md + space[2], marginTop: space[1] }}>
          <Icon name="CircleAlert" size={iconSize.sm} color={colors.danger} />
          <Text style={{ flex: 1, color: colors.danger, ...font.caption }}>{`The reply failed: ${message.failure}`}</Text>
        </View>
      ) : null}
    </View>
  );
}

// Your message its host refused (a local agent that can't take images, SWE-1658): why, then Edit
// (its text and images back in the box) or Discard.
function UnsentMessage({ theme, chatId, message }: { theme: PluginTheme; chatId: string; message: ChatMessage }) {
  const colors = paletteOf(theme);
  const source = useSource();
  const toast = useToast();
  const queryClient = useQueryClient();
  const act = useMutation({
    mutationFn: (action: "edit" | "discard") => callOn(source, chatUnsentRpc, { chatId, messageId: message.id, action }),
    onSuccess: (result, action) => {
      if (action === "edit") restoreDraft(ticketDraftPrefix(sourceKey(source), chatLane(chatId)), result.text, result.files);
      void queryClient.invalidateQueries({ queryKey: keyFor(source, "chat", chatId) });
    },
    onError: (error: Error) => toast.error(`Couldn't change the message: ${error.message}`),
  });
  const button = (label: string, action: "edit" | "discard") => (
    <Pressable accessibilityRole="button" accessibilityLabel={`${label} the message not sent`} disabled={act.isPending} onPress={() => act.mutate(action)}
      style={({ pressed }) => ({ minHeight: heights.tap, minWidth: heights.tap, justifyContent: "center", paddingHorizontal: space[1], borderRadius: radii.md, backgroundColor: pressed ? colors.pressed : "transparent" })}>
      <Text style={{ ...font.label, color: colors.link }}>{label}</Text>
    </Pressable>
  );
  return (
    <View accessibilityLabel={`Not sent: ${message.failure}`} style={{ gap: space[0.5], marginLeft: avatarSize.md + space[2], marginTop: space[1] }}>
      <View style={{ flexDirection: "row", alignItems: "center", gap: space[1.5] }}>
        <Icon name="CircleAlert" size={iconSize.sm} color={colors.danger} />
        <Text style={{ flex: 1, color: colors.danger, ...font.caption }}>{`Not sent: ${message.failure}`}</Text>
      </View>
      <View style={{ flexDirection: "row", gap: space[2] }}>
        {button("Edit", "edit")}
        {button("Discard", "discard")}
      </View>
    </View>
  );
}

// The agent's turn in flight, as Multica draws it under your message: eight spokes fading in turn,
// "<agent> is replying" with a light passing over it, and how long it has been at it. A turn still
// waiting for the agent is still, with a clock.
// On a local connection the row ends with Stop (dimmed, saying why, where this host can't stop).
function TurnRow({ theme, chat, line, stop = null }: { theme: PluginTheme; chat: ChatSummary; line: string; stop?: { reason: string | null; pending: boolean; onPress(): void } | null }) {
  const colors = paletteOf(theme);
  const queued = !line.includes(" is replying");
  const [label, ...rest] = line.split(" · ");
  const stopButton = stop ? (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={stop.reason ?? (stop.pending ? "Stopping the reply" : "Stop the reply")}
      accessibilityState={{ disabled: Boolean(stop.reason) || stop.pending }}
      disabled={Boolean(stop.reason) || stop.pending}
      onPress={stop.onPress}
      hitSlop={8}
      style={({ pressed }) => ({ flexDirection: "row", alignItems: "center", gap: space[1], marginLeft: "auto", paddingHorizontal: space[2], paddingVertical: space[1], borderRadius: radii.md, borderWidth: 1, borderColor: colors.border, backgroundColor: pressed ? colors.pressed : "transparent", opacity: stop.reason ? 0.5 : 1 })}
    >
      <Icon name="Square" size={iconSize.xs} color={stop.reason ? colors.textMuted : colors.danger} />
      <Text style={{ color: colors.text, ...font.caption }}>{stop.pending ? "Stopping…" : "Stop"}</Text>
    </Pressable>
  ) : null;
  return (
    <View accessibilityLabel={line} accessibilityLiveRegion="polite" style={{ flexDirection: "row", alignItems: "center", gap: space[1.5], paddingLeft: space[1] }}>
      {queued ? <Icon name="Clock" size={iconSize.sm} color={colors.textMuted} /> : <Spokes size={iconSize.sm} color={colors.text} />}
      {queued ? (
        <Text style={{ flexShrink: 1, color: colors.textMuted, ...font.caption }}>{label}</Text>
      ) : (
        <Shimmer testID="replying-shimmer" text={label!} style={font.caption} color={colors.textMuted} highlight={colors.text} />
      )}
      {rest.length ? <Text style={{ color: colors.textMuted, ...font.caption, fontVariant: ["tabular-nums"] }}>{`· ${rest.join(" · ")}`}</Text> : null}
      {stopButton}
    </View>
  );
}
