import { useInSidebarReader, useReportShownTicket } from "./open-on";
import { countRender } from "./perf";
import { adjacentActive, keepActive, removeActive, selectActive, useActiveTickets } from "./active-tickets";
import { sameActiveTicket } from "./active-tickets-model";
import type { CommentCursor, RecentTicket } from "../shared/contracts";
import type { PluginTheme } from "@getpaseo/plugin";
import { sourceKey, useRpc, useKey, useSource } from "./source";
import { useWorkspaceTicket } from "./sidebar-presence";
import { ticketIdentity } from "./reader-stack";
import { useCommentPageLoader, useCommentsLoader } from "./issues-query";
import { entriesFor, laneOf } from "./outbox";
import { forgetShown, useOutboxEntries, useShownTicket } from "./outbox-store";
import { useRememberOpenedTicket } from "./search-prefs";
import { HostTag } from "./host-tag";
import { Avatar } from "./avatar";
import { useOptionalShownHosts } from "./hosts";
import { Icon } from "@getpaseo/plugin/client/ui";
import { useInfiniteQuery, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { openExternalUrl, useSettings } from "@getpaseo/plugin/client";
import { useLinkScope } from "./link-chips";
import { ticketMarkdown, ticketWebUrl } from "../shared/web-links";
import { canCopy, canShare, copy, COPIED_MS, share } from "./share";
import { Pressable, RefreshControl, type ScrollView, Text, View } from "react-native";
import { issueRpc, navSettings, ticketActivityRpc } from "../shared/contracts";
import { contextBarShown, followOffset, initialScroll, latestItem, latestOffscreen, latestOffset, spanVisible, unseenAfter, type ScrollGeometry } from "./ticket-scroll";
import { KeyboardAwareScrollView, KeyboardAwareView } from "./keyboard";
import { ChatFabClearance, HeaderChatButton, useChatPage, useFabInset } from "./chat-panel";
import { useLiveUpdates } from "./live";
import { recallScroll, rememberScroll } from "./layout-flip";
import { anchorOffset, begin, cancel, IDLE, mayScroll, pickAnchor, scrolled, scrollEvent, settle, type AutoScroll } from "./auto-scroll";
import { StopUnavailable, TicketActivity, WaitingRuns } from "./ticket-activity";
import { activityPhrase } from "./activity";
import { TicketPermissions } from "./ticket-permissions";
import { TicketHeading } from "./ticket-heading";
import { Composer } from "./ticket-composer";
import { TicketProperties } from "./ticket-properties";
import { useTicketPickerKey } from "./field-editors";
import { useStored } from "./use-stored";
import { clearDrafts, writeDraft } from "./drafts";
import { TicketWorkspaces } from "./ticket-workspaces";
import { TicketCommand } from "./ticket-command";
import { useQueuedAction } from "./queued-comment";
import { queuedTargets } from "../shared/queued-comment";
import { useIsLocal } from "./local";
import { UndoToastRow } from "./inbox-ticket";
import type { FieldRequest } from "./ticket-details";
import { useShortcut, useShortcutScope } from "./shortcut-runtime";
import { StatusIcon } from "./status-icon";
import { TicketPrs } from "./ticket-prs";
import { buildTimeline, isActive, waitingRunIds, workingLabel } from "./ticket-timeline";
import { settleMemory, settleRuns } from "./run-settle";
import { headerNavigation, type TicketNav } from "./rapid";
import { useNow } from "./use-now";
import { hostErrorMessage } from "./host-error";
import { TicketSkeleton } from "./skeleton";
import { ticketHint } from "./ticket-hint";
import { Beam, Fade, Spinner, useWebHover } from "./motion-views";
import { avatarSize, font, heights, iconSize, panels, radii, space, weight } from "./tokens";
import { headerActionsForm } from "./pane-layout";
import { paletteOf } from "./palette";

// Without the live stream: poll, faster while an agent works on the ticket.
const ACTIVE_REFRESH_MS = 5_000;
const IDLE_REFRESH_MS = 30_000;
// With it: comments and run steps are not in the watcher's snapshot, so keep refetching them while a
// run is in flight. Otherwise `issue:<id>` topics refresh the page.
const LIVE_COMMENTS_REFRESH_MS = 10_000;
const LIVE_STEP_REFRESH_MS = 5_000;
// Multica's text column: 692 wide, inside 32 px sides.
const COLUMN_MAX_WIDTH = panels.content - 2 * space[8];
const PANEL_WIDTH = 300;
const PANEL_MIN_COLUMN = 420;
// How long the first scroll to the newest activity keeps up with the page laying out.
const SETTLE_MS = 1500;
// How long after the scroll to a comment you sent a later layout may still correct it, and how long
// the page waits for that comment to be laid out at all.
const FOLLOW_SETTLE_MS = 800;
const FOLLOW_MAX_MS = 5_000;
// Opening at a highlighted comment from a link: a frame's wait, a little room above it.
const HIGHLIGHT_MS = 1_000;
const HIGHLIGHT_MARGIN = 8;
// The user has stopped scrolling this long: the page notes what they are reading.
const ANCHOR_REST_MS = 200;

type Measurable = { measureInWindow?(callback: (x: number, y: number, width: number, height: number) => void): void };

function onScreen(node: Measurable | null): Promise<{ top: number; bottom: number } | null> {
  return new Promise((resolve) => {
    if (!node?.measureInWindow) return resolve(null);
    node.measureInWindow((_x, y, _width, height) => resolve(height > 0 ? { top: y, bottom: y + height } : null));
  });
}

export interface TicketPageProps {
  theme: PluginTheme;
  compact: boolean;
  issueId: string;
  // The ticket key the host shows in its own title (a phone). While the page shows that ticket, the
  // header bar leaves the key and title out, so there is one header, not two.
  hostKey?: string;
  // Scroll to this comment and tint it, when a link names it.
  highlightCommentId?: string;
  forceLatest?: boolean;
  // Shows a back button at the start of the header bar, labelled `backLabel` (default "Back to board").
  onBack?(): void;
  backLabel?: string;
  // The one previous / next pair (client/rapid.ts pickNavigation), as ‹ › in the header bar.
  navigation?: TicketNav;
  onOpenActive?(ticket: RecentTicket): void;
  onOpenInbox?(): void;
  // The "…" menu at the end of the header bar: Mark unread, Jump to next (checkable) and the like.
  menu?: TicketMenuItem[];
  // Above the composer: an Undo toast after archiving or snoozing, say.
  footer?: ReactNode;
  onOpenPr(repo: string, number: number): void;
  // Sub-issue taps; without it sub-issues are not tappable.
  onOpenIssue?(issueId: string, identifier?: string): void;
  // Rapid review (client/rapid-view.tsx): its bar and banner under the header, and a call when the
  // main composer has sent a comment to the agent.
  rapid?: ReactNode;
  onCommentSent?(): void;
  // Extra buttons at the end of the header bar (the inbox's Archive / Snooze), and what they open
  // under it.
  actions?: ReactNode;
  actionsPanel?: ReactNode;
  // The same actions where the page is narrow (issue #157, pane-layout.ts headerActionsForm): as
  // icons, then as items at the start of the "…" menu, rather than cut off.
  actionIcons?: ReactNode;
  actionItems?: TicketMenuItem[];
}

export interface TicketMenuItem {
  label: string;
  accessibilityLabel?: string;
  onPress(): void;
  // A checkable item (Jump to next): drawn with a tick when on.
  checked?: boolean;
  // An action that confirms in place (Copy link): what to show instead of its label for a moment
  // ("Link copied"), or null to close the menu at once.
  run?(): Promise<string | null>;
}

export function HeaderButton({ theme, compact, icon, label, onPress, active = false, disabled = false, tint }: { theme: PluginTheme; compact?: boolean; icon: string; label: string; onPress(): void; active?: boolean; disabled?: boolean; tint?: string }) {
  const colors = paletteOf(theme);
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ selected: active, disabled }}
      disabled={disabled}
      onPress={onPress}
      // A phone gets a 44pt target: 16 + 2 × 8 padding (32 drawn) + 2 × 6 slop.
      hitSlop={6}
      style={({ pressed }) => ({ padding: compact ? space[2] : space[1.5], borderRadius: radii.md, opacity: disabled ? 0.4 : 1, backgroundColor: pressed || active ? colors.selected : "transparent" })}
    >
      <Icon name={icon} size={iconSize.md} color={tint ?? colors.textMuted} />
    </Pressable>
  );
}

// Shows while the page's newest activity is below the view; the dot says something arrived while you
// were scrolled up. It sits in its own strip just above the composer, on the left, not over the page,
// so it never covers a button in the timeline.
function JumpToLatest({ theme, compact, unseen, onPress }: { theme: PluginTheme; compact: boolean; unseen: boolean; onPress(): void }) {
  const colors = paletteOf(theme);
  const hover = useWebHover();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={unseen ? "Jump to latest, new activity" : "Jump to latest"}
      onPress={onPress}
      hitSlop={6}
      style={({ pressed }) => ({
        alignSelf: "flex-start",
        marginLeft: compact ? space[3] : space[6],
        marginTop: space[1.5],
        flexDirection: "row",
        alignItems: "center",
        gap: space[1.5],
        paddingHorizontal: compact ? space[2.5] : space[3],
        paddingVertical: compact ? space[2] : space[1.5],
        borderRadius: radii.full,
        borderWidth: 1,
        borderColor: colors.border,
        backgroundColor: pressed ? colors.pressed : colors.surface,
        ...hover,
      })}
    >
      <Icon name="ArrowDown" size={iconSize.sm} color={colors.text} />
      <Text style={{ color: colors.text, ...font.label }}>Latest</Text>
      {unseen ? <View style={{ width: 7, height: 7, borderRadius: radii.sm, backgroundColor: colors.unread }} /> : null}
    </Pressable>
  );
}

// The ticket as one page, like Multica's own: title and description first, then the Activity timeline
// with a live row for each run in flight, a composer docked at the bottom, and the properties in a side
// panel (wide) or a collapsible section (phone). Hosts: the ticket screen and the inbox's detail pane.
export function TicketPage({ theme, compact, issueId, hostKey, highlightCommentId, forceLatest, onBack, backLabel = "Back to board", navigation: usualNavigation, onOpenActive, onOpenInbox, menu: givenMenu, footer, onOpenPr, onOpenIssue, rapid, onCommentSent, actions: givenActions, actionsPanel, actionIcons, actionItems }: TicketPageProps) {
  countRender("TicketPage");
  const qk = useKey();
  const source = useSource();
  const hosts = useOptionalShownHosts();
  const colors = paletteOf(theme);
  const getIssue = useRpc(issueRpc);
  const getComments = useCommentsLoader();
  const getCommentPage = useCommentPageLoader();
  const getActivity = useRpc(ticketActivityRpc);
  const queryClient = useQueryClient();
  const { live, stream } = useLiveUpdates();
  // The side panel starts open when the page is wide enough to keep a readable column beside it
  // (the inbox shows a ticket next to the rail and the list); the header button overrides that.
  const [pageWidth, setPageWidth] = useState(0);
  const [panelChoice, setPanelChoice] = useState<boolean | null>(null);
  // A field picker left open (with its search) by a layout flip (issue #187) keeps the properties
  // shown on the other layout too; hiding them on a phone closes it.
  const pickerKey = useTicketPickerKey(issueId);
  const [pickerOpen] = useStored<string>(`${pickerKey}:editing`);
  const panelOpen = panelChoice ?? (pickerOpen !== null || pageWidth === 0 || pageWidth >= PANEL_WIDTH + PANEL_MIN_COLUMN);
  const [propertiesChoice, setPropertiesChoice] = useState(false);
  const propertiesOpen = propertiesChoice || pickerOpen !== null;
  // Shown for a picker kept by a flip, they stay shown once it closes, as if opened by hand.
  useEffect(() => {
    if (pickerOpen === null) return;
    if (compact) setPropertiesChoice(true);
    else if (panelChoice === null) setPanelChoice(true);
  }, [pickerOpen !== null]);
  // Hiding the properties by hand (a phone's section, the wide panel's button or Mod+I) closes the
  // picker in them, so neither a flip nor the next visit brings its search back.
  const closePicker = () => {
    clearDrafts(`${pickerKey}:query:`);
    writeDraft(`${pickerKey}:editing`, null);
  };
  const setPropertiesOpen = (open: boolean) => {
    if (!open) closePicker();
    setPropertiesChoice(open);
  };
  const setPanelOpen = (open: boolean) => {
    if (!open) closePicker();
    setPanelChoice(open);
  };
  const [menuOpen, setMenuOpen] = useState(false);
  // Keyboard: S, A, P, L, Shift+D and Shift+P open that property's editor (showing the properties
  // first), R focuses the comment box, J / K go to the next and previous ticket where the page has
  // them, Mod+I shows or hides the properties.
  const [fieldRequest, setFieldRequest] = useState<FieldRequest | null>(null);
  const [replyRequest, setReplyRequest] = useState(0);
  const [commandRequest, setCommandRequest] = useState(0);
  const scope = useShortcutScope("ticket");
  const [refreshing, setRefreshing] = useState(false);
  const scrollRef = useRef<ScrollView>(null);
  const contentRef = useRef<View>(null);
  const highlighted = useRef(false);
  // Scrolling (client/ticket-scroll.ts): where the page is, where the title ends and the newest
  // activity starts; what floats over it (the context bar, Jump to latest and its dot).
  const nav = useSettings(navSettings);
  const openAtLatest = forceLatest || nav.status !== "ready" || !nav.values.openTicketsAtTop;
  const [jumpedToLatest, setJumpedToLatest] = useState(false);
  const order = openAtLatest || jumpedToLatest ? "latest" : "oldest";
  const padTop = compact ? space[4] : space[8];
  const geometry = useRef<ScrollGeometry>({ y: 0, viewport: 0, content: 0, titleBottom: null, latestTop: null });
  const latestRef = useRef<View>(null);
  const [floating, setFloating] = useState({ bar: false, offscreen: false, unseen: false });
  // Live run rows (their views and where they sit in the page): while one is on screen the header's
  // working chip is left out, so the same run is not shown twice.
  const liveViews = useRef(new Map<string, View>());
  const liveSpans = useRef(new Map<string, { top: number; bottom: number }>());
  const [liveShown, setLiveShown] = useState(false);
  const seenLatest = useRef<string | null>(null);
  // The page scrolls on its own only to finish an explicit action (client/auto-scroll.ts): opening
  // at the newest activity or at a highlighted comment, and showing a comment you sent. Any scroll of
  // yours ends it at once; nothing else (a refresh, a row changing height, a reply box staying open)
  // scrolls the page.
  const auto = useRef<AutoScroll>(IDLE);
  // The first scroll (to the newest activity, when that is where the ticket opens) is decided once:
  // never again after the user scrolls, nor when new activity arrives later.
  const initialDone = useRef(false);
  // Timeline items, and the one across the top edge of the view once the user stops scrolling: the
  // page keeps it still when something above it changes height (a reply landing in an older thread).
  const itemViews = useRef(new Map<string, View>());
  const anchor = useRef<{ id: string; offset: number } | null>(null);
  const anchorTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const userScrollAt = useRef(0);

  const hint = ticketHint(issueId) ?? (hostKey ? { identifier: hostKey } : undefined);
  const issue = useQuery({
    queryKey: qk("issue", issueId),
    queryFn: () => getIssue({ id: issueId }),
    refetchInterval: live ? false : IDLE_REFRESH_MS,
  });
  // "Open in browser" in the "…" menu: Multica's own page for the ticket, when the connection's web
  // app is known (issue #126; a local connection has none).
  // Copy link, Copy key, Copy as Markdown, Share… (phone) and Open in browser (issue #127). A local
  // connection has no web address: only the key.
  const webUrl = ticketWebUrl(useLinkScope(source), issue.data?.identifier);
  const ticketKey = issue.data?.identifier ?? null;
  const ticketTitle = issue.data?.title ?? null;
  const { values: { tickets: activeTickets } } = useActiveTickets();
  const currentActive = { source: sourceKey(source), issueId };
  const inActive = activeTickets.some((ticket) => sameActiveTicket(ticket, currentActive));
  function activeStep(step: -1 | 1, label: string) {
    const next = adjacentActive(activeTickets, currentActive, step);
    return next && onOpenActive ? { label, accent: false, go: () => { selectActive(next); onOpenActive(next); } } : null;
  }
  // A phone walks its Active tickets, unless Jump to next is on: then ‹ › walk the tickets needing you.
  const navigation = headerNavigation(usualNavigation, compact && onOpenActive ? {
    caughtUp: false,
    previous: activeStep(-1, "Previous active ticket"),
    next: activeStep(1, "Next active ticket"),
  } : null);
  const activeItems: TicketMenuItem[] = compact && onOpenActive && ticketKey && ticketTitle
    ? [{ label: inActive ? "Remove from Active" : "Keep in Active", onPress: () => {
        if (inActive) removeActive(currentActive);
        else keepActive(source, { issueId, identifier: ticketKey, title: ticketTitle });
      } }]
    : [];
  const copied = (done: boolean, what: string) => (done ? `${what} copied` : "Couldn't copy");
  const copyLink = webUrl && canCopy ? async () => copied(await copy(webUrl), "Link") : null;
  const linkItems: TicketMenuItem[] = [
    ...(copyLink ? [{ label: "Copy link", onPress: () => {}, run: copyLink }] : []),
    ...(ticketKey && canCopy ? [{ label: "Copy key", accessibilityLabel: `Copy key ${ticketKey}`, onPress: () => {}, run: async () => copied(await copy(ticketKey), "Key") }] : []),
    ...(webUrl && ticketKey && ticketTitle && canCopy ? [{ label: "Copy as Markdown", onPress: () => {}, run: async () => copied(await copy(ticketMarkdown(ticketKey, ticketTitle, webUrl)), "Markdown") }] : []),
    ...(compact && webUrl && ticketKey && canShare ? [{ label: "Share…", onPress: () => {}, run: async () => ((await share(`${ticketKey} ${ticketTitle ?? ""}`.trim(), webUrl)) ? null : "Couldn't share") }] : []),
    ...(webUrl ? [{ label: "Open in browser", onPress: () => void openExternalUrl(webUrl) }] : []),
  ];
  // Wide and narrow: the header's own actions as buttons, icons or menu items (pane-layout.ts).
  const actionsForm = compact ? "buttons" : headerActionsForm(pageWidth);
  const actions = actionsForm === "icons" && actionIcons ? actionIcons : actionsForm === "menu" && actionItems ? null : givenActions;
  const overflow = actionsForm === "menu" && actionItems ? actionItems : [];
  const menu = linkItems.length || overflow.length || activeItems.length ? [...overflow, ...activeItems, ...(givenMenu ?? []), ...linkItems] : givenMenu;
  // A copy's confirmation shows in place of the item pressed, in the menu row under the header (it
  // covers nothing), then the row closes.
  const [confirmed, setConfirmed] = useState<{ label: string; text: string } | null>(null);
  useEffect(() => {
    if (!confirmed) return;
    const timer = setTimeout(() => {
      setConfirmed(null);
      setMenuOpen(false);
    }, COPIED_MS);
    return () => clearTimeout(timer);
  }, [confirmed]);
  const runItem = async (item: TicketMenuItem) => {
    const text = await item.run?.();
    if (text) setConfirmed({ label: item.label, text });
    else setMenuOpen(false);
  };
  // In the workspace: the sidebar's swipe left goes back to this ticket only while it is here.
  const inSidebarReader = useInSidebarReader();
  useWorkspaceTicket(inSidebarReader ? null : ticketIdentity(source, issueId));
  // Search's "Recently opened", on this device.
  useRememberOpenedTicket(source, issue.data ? { issueId, identifier: issue.data.identifier, title: issue.data.title } : null);
  useReportShownTicket(issue.data ? { issueId, identifier: issue.data.identifier, title: issue.data.title } : null);
  // The chat offers this ticket as context (issue #156).
  useChatPage(issue.data ? { kind: "issue", id: issueId, label: issue.data.identifier, title: issue.data.title, source: sourceKey(source) } : null);
  const activity = useQuery({
    queryKey: qk("activity", issueId),
    queryFn: () => getActivity({ issueId }),
    refetchInterval: (query) => {
      const working = query.state.data?.runs.some(isActive) ?? false;
      if (live) return working ? LIVE_STEP_REFRESH_MS : false;
      return working ? ACTIVE_REFRESH_MS : IDLE_REFRESH_MS;
    },
  });
  const runs = activity.data?.runs ?? [];
  const working = runs.some(isActive);
  // Comment links keep the full timeline for arbitrary targets. Normal opens fetch only one window.
  const commentInterval = live ? (working && !stream ? LIVE_COMMENTS_REFRESH_MS : false) : working ? ACTIVE_REFRESH_MS : IDLE_REFRESH_MS;
  const linkedComments = useQuery({
    queryKey: qk("comments", issueId),
    queryFn: () => getComments({ issueId }),
    enabled: Boolean(highlightCommentId),
    refetchInterval: commentInterval,
  });
  const pages = useInfiniteQuery({
    queryKey: qk("comments", issueId, order),
    queryFn: ({ pageParam }) => getCommentPage({ issueId, order, cursor: pageParam }),
    initialPageParam: null as CommentCursor | null,
    getNextPageParam: (page) => page.next,
    enabled: !highlightCommentId && (forceLatest || nav.status !== "loading"),
    refetchInterval: commentInterval,
  });
  const pagedComments = useMemo(() => {
    const [first, ...rest] = pages.data?.pages ?? [];
    if (!first) return undefined;
    const threads = new Map(first.threads.map((thread) => [thread.root.id, thread]));
    for (const page of rest) {
      for (const thread of page.threads) if (!threads.has(thread.root.id)) threads.set(thread.root.id, thread);
    }
    return { ...first, threads: [...threads.values()] };
  }, [pages.data]);
  const comments = highlightCommentId ? linkedComments : pages;
  const commentData = highlightCommentId ? linkedComments.data : pagedComments;
  const now = useNow(working);

  const data = issue.data;
  const editField = (field: FieldRequest["field"]) => {
    if (!data) return false;
    if (compact) setPropertiesOpen(true);
    else setPanelOpen(true);
    setFieldRequest({ field, at: Date.now() });
  };
  useShortcut("ticket.status", () => editField("status"), { scope });
  useShortcut("ticket.assignee", () => editField("assignee"), { scope });
  useShortcut("ticket.priority", () => editField("priority"), { scope });
  useShortcut("ticket.labels", () => editField("labels"), { scope });
  useShortcut("ticket.due-date", () => editField("dueDate"), { scope });
  useShortcut("ticket.project", () => editField("project"), { scope });
  useShortcut("ticket.reply", () => (data ? setReplyRequest(Date.now()) : false), { scope });
  useShortcut("ticket.command", () => (data ? setCommandRequest(Date.now()) : false), { scope });
  // Copy link (Mod+Shift+,): the menu row opens with its "Link copied" in place.
  useShortcut("ticket.copy-link", () => {
    if (!copyLink) return false;
    setMenuOpen(true);
    void copyLink().then((text) => setConfirmed({ label: "Copy link", text }));
  }, { scope });
  useShortcut("ticket.next", () => (navigation?.next ? navigation.next.go() : false), { scope });
  useShortcut("ticket.previous", () => (navigation?.previous ? navigation.previous.go() : false), { scope });
  useShortcut("ticket.properties", () => (compact ? setPropertiesOpen(!propertiesOpen) : setPanelOpen(!panelOpen)), { scope });
  // A run that finishes on screen keeps its row for a moment, settled (client/run-settle.ts).
  const settleMemoryRef = useRef(settleMemory());
  const [, resettle] = useState(0);
  const settledRuns = settleRuns(settleMemoryRef.current, runs, Date.now());
  useEffect(() => {
    if (settledRuns.next === null) return;
    const timer = setTimeout(() => resettle((n) => n + 1), Math.max(0, settledRuns.next - Date.now()));
    return () => clearTimeout(timer);
  }, [settledRuns.next]);
  const items = commentData && activity.data ? buildTimeline(commentData.threads, activity.data.events, settledRuns.runs) : [];
  // Your comments on this ticket still in the outbox (client/outbox.ts). One the comments already
  // include is drawn as itself and dropped from the outbox, so it never shows twice.
  const outbox = useOutboxEntries();
  const lane = laneOf({ source: sourceKey(source), issueId });
  useShownTicket(lane);
  const knownIds = new Set((commentData?.threads ?? []).flatMap((thread) => [thread.root.id, ...thread.replies.map((reply) => reply.id)]));
  const pending = entriesFor(outbox, sourceKey(source), issueId).filter((entry) => !knownIds.has(entry.commentId ?? ""));
  // The shortcut can only send a comment that has an arrow on the card.
  const queuedAct = useQueuedAction();
  const targets = queuedTargets(commentData?.threads ?? [], runs, useIsLocal(), pending);
  useShortcut("ticket.steer", () => {
    const newest = [...targets.values()].filter((target) => target.actions.steer).sort((a, b) => a.comment.createdAt.localeCompare(b.comment.createdAt)).at(-1);
    if (!newest || !data) return false;
    void queuedAct({ issueId, identifier: data.identifier, ...newest }, "steer");
  }, { scope });
  const shownSent = entriesFor(outbox, sourceKey(source), issueId).some((entry) => entry.status === "sent" && knownIds.has(entry.commentId ?? ""));
  useEffect(() => {
    if (shownSent) forgetShown(knownIds);
  }, [shownSent, comments.dataUpdatedAt]);
  const latest = commentData && activity.data ? latestItem(items) : null;
  const newestPending = pending.filter((entry) => !entry.parentId).at(-1) ?? null;
  const latestKey = newestPending ? `pending:${newestPending.id}` : (latest?.key ?? null);
  // After a send the page scrolls once to your comment (or a thread's pending reply), once it is laid
  // out: `following` is its outbox id. For a moment after that first scroll a later layout (the
  // viewport growing back as the composer empties, Markdown sizing) may correct it, but only when the
  // comment is out of view, so the page never jumps again (not when the send completes either).
  const [following, setFollowing] = useState<string | null>(null);
  const followRef = useRef<View>(null);
  // Wait for the settings: opening at the top and then jumping would be the jarring part.
  // After a layout flip (a rotation) the page comes back to where it was scrolled (issue #187), for a
  // few seconds while it lays out, until the user scrolls.
  const scrollKey = `ticket:${sourceKey(source)}:${issueId}`;
  const restore = useRef<{ fraction: number; until: number } | null>(null);
  const restoreAsked = useRef(false);
  if (!restoreAsked.current) {
    restoreAsked.current = true;
    const fraction = recallScroll(scrollKey);
    if (fraction !== null) restore.current = { fraction, until: Date.now() + 6000 };
  }
  // Wait for the opening fetch even when the previous timeline is already in cache.
  const timelineReady = Boolean(commentData && activity.data);
  const timelineRefetching = (comments.isFetching && !comments.isFetchedAfterMount) || (activity.isFetching && !activity.isFetchedAfterMount);
  const start = restore.current ? "top" : (!forceLatest && nav.status === "loading") || (order === "latest" && !highlightCommentId && (!timelineReady || timelineRefetching))
    ? null
    : initialScroll({ highlightCommentId, openAtLatest: order === "latest", hasLatest: latestKey !== null });

  function updateLive() {
    const g = geometry.current;
    const shown = [...liveSpans.current.values()].some((span) => spanVisible(span, g));
    setLiveShown((current) => (current === shown ? current : shown));
  }

  function measureLiveRow(id: string, view: View) {
    const content = contentRef.current;
    if (!content) return;
    view.measureLayout(content, (_x, y, _width, height) => {
      if (liveViews.current.get(id) !== view) return;
      liveSpans.current.set(id, { top: y + padTop, bottom: y + padTop + height });
      updateLive();
    });
  }

  function measureLive() {
    for (const [id, view] of liveViews.current) measureLiveRow(id, view);
  }

  // React calls a ref with null and then the view again on every render: the span is dropped with
  // the view and measured again when it comes back, so a row that is gone stops counting.
  function liveRowRef(id: string, view: View | null) {
    if (view) {
      liveViews.current.set(id, view);
      measureLiveRow(id, view);
    } else {
      liveViews.current.delete(id);
      liveSpans.current.delete(id);
    }
  }

  function update() {
    const g = geometry.current;
    updateLive();
    const offscreen = latestOffscreen(g);
    setFloating((current) => {
      const next = { bar: contextBarShown(g), offscreen, unseen: unseenAfter({ key: seenLatest.current, unseen: current.unseen }, { key: latestKey, offscreen }) };
      return next.bar === current.bar && next.offscreen === current.offscreen && next.unseen === current.unseen ? current : next;
    });
    seenLatest.current = latestKey;
  }

  function scrollTo(y: number, animated: boolean) {
    auto.current = scrolled(auto.current, Date.now(), animated);
    scrollRef.current?.scrollTo({ y, animated });
  }

  const jumpToLatest = (animated: boolean) => {
    const g = geometry.current;
    scrollTo(latestOffset({ ...g, content: g.content || Number.POSITIVE_INFINITY }), animated);
  };

  // A tap on Latest or the title: one scroll, which also ends whatever the page was finishing.
  function scrollOnTap(y: number | "latest") {
    auto.current = cancel(auto.current);
    if (y === "latest" && !highlightCommentId && order === "oldest" && pages.hasNextPage) {
      initialDone.current = false;
      anchor.current = null;
      setJumpedToLatest(true);
      return;
    }
    initialDone.current = true;
    if (y === "latest") jumpToLatest(true);
    else scrollTo(y, true);
  }

  function measureLatest() {
    const target = latestRef.current;
    if (!target || !contentRef.current) return;
    target.measureLayout(contentRef.current, (_x, y) => {
      if (target !== latestRef.current) return;
      const g = geometry.current;
      g.latestTop = y + padTop;
      // While the page is still laying out (comments, the run row, Markdown) the first scroll follows
      // the newest activity for a moment, unless the user scrolls.
      if (!initialDone.current && start === "latest" && g.viewport > 0 && g.content >= g.latestTop) {
        initialDone.current = true;
        auto.current = settle(begin(auto.current, "initial", Date.now(), SETTLE_MS), Date.now(), SETTLE_MS);
      }
      if (mayScroll(auto.current, "initial", Date.now())) jumpToLatest(false);
      update();
    });
  }

  function startFollow(id: string, topLevel = false) {
    if (topLevel && !highlightCommentId && order === "oldest" && pages.hasNextPage) {
      anchor.current = null;
      setJumpedToLatest(true);
    }
    initialDone.current = true;
    auto.current = begin(auto.current, "send", Date.now(), FOLLOW_MAX_MS);
    setFollowing(id);
  }

  function measureFollow() {
    const target = followRef.current;
    if (!target || !contentRef.current || !mayScroll(auto.current, "send", Date.now())) return;
    auto.current = settle(auto.current, Date.now(), FOLLOW_SETTLE_MS);
    target.measureLayout(contentRef.current, (_x, y, _width, height) => {
      if (!mayScroll(auto.current, "send", Date.now())) return;
      const offset = followOffset({ top: y + padTop, bottom: y + padTop + height }, geometry.current);
      if (offset !== null) scrollTo(offset, false);
    });
  }

  // React calls a ref with null and then the view again on every render, so the anchor outlives a
  // null; an item that is gone for good has no view to measure, and is left alone.
  function itemRef(id: string, view: View | null) {
    if (view) itemViews.current.set(id, view);
    else itemViews.current.delete(id);
  }

  // Where the items are on screen, against the scroll view's own frame: measured as drawn, so a
  // scroll the bookkeeping has not heard of yet (the browser's own anchoring) can't mislead it.
  function measureOnScreen(ids: string[]) {
    const scroll = scrollRef.current as unknown as Measurable | null;
    return Promise.all([onScreen(scroll), ...ids.map((id) => onScreen((itemViews.current.get(id) ?? null) as unknown as Measurable | null))]).then(([frame, ...rects]) => {
      if (!frame) return null;
      const y = geometry.current.y;
      const spans = new Map<string, { top: number; bottom: number }>();
      ids.forEach((id, index) => {
        const rect = rects[index];
        if (rect) spans.set(id, { top: rect.top - frame.top + y, bottom: rect.bottom - frame.top + y });
      });
      return { y, spans };
    });
  }

  // Once the user stops scrolling: which item is across the top edge, and where.
  function captureAnchor() {
    if (anchorTimer.current) clearTimeout(anchorTimer.current);
    anchorTimer.current = setTimeout(() => {
      void measureOnScreen([...itemViews.current.keys()]).then((measured) => {
        if (measured) anchor.current = pickAnchor(measured.spans, measured.y);
      });
    }, ANCHOR_REST_MS);
  }

  // Something above the item the user was reading changed height: put it back where it was. Not
  // while the page is finishing an action of yours, or while you scroll.
  function keepAnchor() {
    const held = anchor.current;
    if (!held || auto.current.intent !== null || Date.now() - userScrollAt.current < ANCHOR_REST_MS) return;
    void measureOnScreen([held.id]).then((measured) => {
      const span = measured?.spans.get(held.id);
      if (!measured || !span || anchor.current !== held || auto.current.intent !== null) return;
      const offset = anchorOffset(held, { top: span.top, y: measured.y });
      if (offset !== null) scrollTo(offset, false);
    });
  }

  useEffect(() => () => {
    if (anchorTimer.current) clearTimeout(anchorTimer.current);
  }, []);

  useEffect(() => {
    if (start === "top" || start === "highlight") initialDone.current = true;
    geometry.current.latestTop = null;
    measureLatest();
  }, [latestKey, start]);
  // An agent waiting on you (a pending permission, issue #96) says so even beside the live run row,
  // which can't tell waiting from working.
  const waitingOn = data?.activity?.state === "waiting" ? data.activity : null;
  // The runs that wait with it: their row, the line under their comment and the execution log are
  // still and say so (issue #157).
  const waitingRuns = useMemo(() => waitingRunIds(runs, waitingOn), [runs, waitingOn?.agentName, Boolean(waitingOn)]);
  const chip = waitingOn ? activityPhrase("waiting", waitingOn.agentName) : liveShown ? null : workingLabel(runs);
  const chipRun = runs.find((run) => isActive(run) && run.status !== "queued") ?? runs.find(isActive);
  const chipRingColor = waitingOn ? colors.warning : chipRun?.status === "queued" ? colors.queued : colors.working;
  const agents = commentData?.agents ?? data?.agents ?? [];

  function moreComments(label: string) {
    return (
      <Pressable accessibilityRole="button" accessibilityLabel={label} disabled={pages.isFetching} onPress={() => void pages.fetchNextPage()}>
        <Text style={{ color: colors.link, ...font.label }}>
          {pages.isFetchingNextPage ? "Loading comments…" : pages.isFetchNextPageError ? "Retry loading comments" : label}
        </Text>
      </Pressable>
    );
  }

  function refresh() {
    setRefreshing(true);
    const keys = ["issue", "comments", "activity", "ticket-prs"].map((key) => qk(key, issueId));
    void Promise.all(keys.map((queryKey) => queryClient.refetchQueries({ queryKey }))).finally(() => setRefreshing(false));
  }

  function scrollToHighlight(target: View) {
    if (highlighted.current) return;
    highlighted.current = true;
    initialDone.current = true;
    auto.current = begin(auto.current, "highlight", Date.now(), HIGHLIGHT_MS);
    // Wait a frame so the cards above have their final height; not if the user scrolled meanwhile.
    setTimeout(() => {
      const content = contentRef.current;
      if (!content || !mayScroll(auto.current, "highlight", Date.now())) return;
      target.measureLayout(content, (_x, y) => {
        if (!mayScroll(auto.current, "highlight", Date.now())) return;
        auto.current = cancel(auto.current);
        scrollTo(Math.max(0, y + padTop - HIGHLIGHT_MARGIN), false);
      });
    }, 50);
  }

  // A phone's last activity scrolls clear of the floating chat button.
  const fabInset = useFabInset();
  const hostShowsKey = compact && Boolean(hostKey) && data?.identifier === hostKey;
  // Whose ticket: whenever Paseo knows more than one host, or this screen's host (Paseo's header) is
  // another. With a connection other than the host's default, the tag names it too. A phone leaves
  // it out: Paseo's header names the host, and the row has no room for a long label.
  const hostTagShown = !compact && Boolean(hosts && (hosts.buttons.length > 1 || hosts.multi || source.hostId !== hosts.screenHost));
  const hasNav = Boolean(navigation && (navigation.previous || navigation.next || navigation.caughtUp));
  // On a phone whose host title already names the ticket, a bar with nothing to hold is dropped
  // until the title scrolls away; then it floats over the page, so nothing below moves.
  const barEmpty = hostShowsKey && !onBack && !onOpenInbox && !chip && !hasNav && !actions && !menu?.length && !hostTagShown;
  const barFloats = barEmpty && floating.bar;
  // The title sits in large type right under the bar; where the bar is short of room (a phone, or a
  // bar that also holds the inbox's buttons) it names just the key.
  const keyOnly = compact || Boolean(actions);
  // Multica's working chip: the agent's avatar and "<agent> is working" in the accent colour, with its
  // coloured light running round the edge (client/motion-views.tsx Beam). Waiting on you and queued
  // keep a still ring (warning, border) and their icon.
  const chipWorking = Boolean(chip) && !waitingOn && !chip?.endsWith("queued");
  const chipView = chip ? (
    <Beam theme={theme} active={chipWorking} radius={radii.md} fill={colors.page} rest={chipRingColor} style={{ flexShrink: 1, minWidth: 0 }}>
      <View
        accessibilityLabel={chip}
        style={{ flexDirection: "row", alignItems: "center", gap: space[1.5], paddingHorizontal: space[1.5], height: 26, flexShrink: 1, minWidth: 0 }}
      >
        {waitingOn ? <Icon name="ShieldAlert" size={iconSize.xs} color={colors.warning} /> : !chipWorking ? <Icon name="Clock" size={iconSize.xs} color={colors.textMuted} /> : chipRun ? <Avatar theme={theme} name={chipRun.agentName} agent size={avatarSize.sm} /> : <Spinner size={iconSize.xs} color={colors.working} />}
        <Text numberOfLines={1} style={{ flexShrink: 1, color: chipWorking ? colors.working : colors.text, ...font.caption }}>
          {chip}
        </Text>
      </View>
    </Beam>
  ) : null;
  // ‹ ›: with Jump to next on, › is drawn in the accent colour and names the next ticket needing you.
  const navButtons = navigation && hasNav ? (
    <>
      <HeaderButton theme={theme} compact={compact} icon="ChevronLeft" label={navigation.previous?.label ?? "Previous ticket"} disabled={!navigation.previous} onPress={() => navigation.previous?.go()} />
      <HeaderButton
        theme={theme}
        compact={compact}
        icon="ChevronRight"
        label={navigation.next?.label ?? (navigation.caughtUp ? "All caught up" : "Next ticket")}
        disabled={!navigation.next}
        tint={navigation.next?.accent ? colors.brand : undefined}
        onPress={() => navigation.next?.go()}
      />
    </>
  ) : null;
  const menuButton = menu?.length ? <HeaderButton theme={theme} compact={compact} icon="Ellipsis" label="More actions" active={menuOpen} onPress={() => setMenuOpen(!menuOpen)} /> : null;
  const menuPanel =
    menuOpen && menu?.length ? (
      <View style={{ flexDirection: "row", flexWrap: "wrap", gap: space[1.5], justifyContent: "flex-end", paddingHorizontal: compact ? space[3] : space[4], paddingVertical: space[2], borderBottomWidth: 1, borderBottomColor: colors.divider }}>
        {menu.map((item) => (
          <Pressable
            key={item.label}
            accessibilityRole={item.checked === undefined ? "button" : "checkbox"}
            accessibilityLabel={item.accessibilityLabel ?? item.label}
            accessibilityState={item.checked === undefined ? undefined : { checked: item.checked }}
            onPress={() => {
              if (item.run) return void runItem(item);
              item.onPress();
              if (item.checked === undefined) setMenuOpen(false);
            }}
            hitSlop={4}
            style={({ pressed }) => ({ flexDirection: "row", alignItems: "center", gap: space[1.5], minHeight: compact ? 36 : undefined, paddingHorizontal: space[3], paddingVertical: space[1.5], borderRadius: radii.md, borderWidth: 1, borderColor: item.checked ? colors.selectedBorder : colors.border, backgroundColor: pressed ? colors.pressed : colors.surface })}
          >
            {item.checked === undefined ? null : <Icon name={item.checked ? "SquareCheck" : "Square"} size={iconSize.sm} color={item.checked ? colors.checkMark : colors.textMuted} />}
            {confirmed?.label === item.label ? <Icon name="Check" size={iconSize.sm} color={colors.checkMark} /> : null}
            <Text style={{ color: colors.text, ...font.label }}>{confirmed?.label === item.label ? confirmed.text : item.label}</Text>
          </Pressable>
        ))}
      </View>
    ) : null;
  const barStyle = {
    flexDirection: "row" as const,
    alignItems: "center" as const,
    gap: space[1.5],
    minHeight: 44,
    paddingHorizontal: compact ? space[3] : space[4],
    paddingVertical: compact ? space[0.5] : space[1.5],
    borderBottomWidth: 1,
    borderBottomColor: colors.divider,
    backgroundColor: colors.page,
  };
  // A phone: one context row under Paseo's title (which names the ticket): status, what is running,
  // then Archive / Snooze, ‹ › and "…" as 32pt icons.
  const compactBar = (
    <View style={barStyle}>
      {onBack && <HeaderButton theme={theme} compact icon="ArrowLeft" label={backLabel} onPress={onBack} />}
      {onOpenInbox && <HeaderButton theme={theme} compact icon="Inbox" label="Open Inbox" onPress={onOpenInbox} />}
      {data ? (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={`${data.identifier}: ${data.title}, ${data.statusName}. Scroll to the top`}
          onPress={() => scrollOnTap(0)}
          hitSlop={8}
          style={{ flexDirection: "row", alignItems: "center", gap: space[1.5], flexShrink: hostShowsKey ? 0 : 1, flex: hostShowsKey ? undefined : 1, minWidth: 0 }}
        >
          <StatusIcon theme={theme} category={data.statusCategory} label={data.statusName} size={14} />
          {hostShowsKey ? null : (
            // Paseo's title bar names the list ("Inbox", "Issues"), so this row names the ticket shown,
            // which stays right when archive or ‹ › change it in place.
            <Text numberOfLines={1} style={{ flex: 1, minWidth: 0, color: colors.text, ...font.label }}>
              <Text style={{ fontWeight: weight.semibold }}>{data.identifier}</Text>
              {`  ${data.title}`}
            </Text>
          )}
        </Pressable>
      ) : null}
      {hostShowsKey ? (
        <>
          {chipView ? <View style={{ marginLeft: space[1], flexShrink: 1, minWidth: 0 }}>{chipView}</View> : null}
          <View style={{ flex: 1 }} />
        </>
      ) : chip && (chipRun || waitingOn) ? (
        // No room for "<agent> is working" beside the title: the agent's avatar in an accent ring
        // (the warning colour while it waits on you).
        <Beam theme={theme} active={chipWorking} radius={radii.full} fill={colors.page} rest={chipRingColor}>
          <View accessibilityLabel={chip} style={{ padding: 2 }}>
            <Avatar theme={theme} name={chipRun?.agentName ?? waitingOn?.agentName ?? "?"} agent size={20} />
          </View>
        </Beam>
      ) : null}
      {actions}
      {navButtons}
      {menuButton}
    </View>
  );
  // Wide: the Chat button ends the row (issue #111); whatever doesn't fit beside it (a narrow pane
  // with the chat panel open) is cut off rather than pushing the button out of sight.
  const wideBar = (
    <View style={barStyle}>
      <View style={{ flex: 1, minWidth: 0, flexDirection: "row", alignItems: "center", gap: space[1.5], overflow: "hidden" }}>
      {onBack && <HeaderButton theme={theme} compact={compact} icon="ArrowLeft" label={backLabel} onPress={onBack} />}
      {hosts && hostTagShown ? <HostTag theme={theme} label={hosts.label(source.hostId)} hostId={source.hostId} /> : null}
      {data && floating.bar ? (
        // The large title has scrolled away: the bar names the ticket (status, key, title); a tap
        // goes back to the top.
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={`${data.identifier}: ${data.title}, ${data.statusName}. Scroll to the top`}
          onPress={() => scrollOnTap(0)}
          style={{ flex: 1, minWidth: 0, flexDirection: "row", alignItems: "center", gap: space[1.5] }}
        >
          <StatusIcon theme={theme} category={data.statusCategory} label={data.statusName} size={13} />
          <Text numberOfLines={1} style={{ flex: 1, color: colors.text, ...font.label }}>
            {hostShowsKey ? null : <Text style={{ fontWeight: weight.semibold }}>{`${data.identifier}  `}</Text>}
            {data.title}
          </Text>
        </Pressable>
      ) : (
        <Text numberOfLines={1} style={{ flex: 1, color: colors.textMuted, ...font.label }}>
          {data?.details.project && !keyOnly ? `${data.details.project}  ›  ` : ""}
          <Text style={{ color: colors.text, fontWeight: weight.semibold }}>{data?.identifier ?? ""}</Text>
          {data && !keyOnly ? <Text style={{ color: colors.text }}>{`  ${data.title}`}</Text> : null}
        </Text>
      )}
      {chipView}
      {navButtons}
      {actions}
      {menuButton}
      <HeaderButton theme={theme} icon="PanelRight" label={panelOpen ? "Hide properties" : "Show properties"} active={panelOpen} onPress={() => setPanelOpen(!panelOpen)} />
      </View>
      <HeaderChatButton theme={theme} />
    </View>
  );
  const bar = barEmpty && !barFloats ? null : compact ? compactBar : wideBar;
  const header = (
    <>
      {barFloats ? null : bar}
      {menuPanel}
      {actionsPanel}
    </>
  );

  if (!data) {
    return (
      <View style={{ flex: 1, backgroundColor: colors.page }}>
        {header}
        {rapid}
        {hint?.identifier || hint?.title ? (
          // What the opener knew: the key and title draw at once, the rest follows.
          <View accessibilityLabel={`${hint.identifier ?? ""} ${hint.title ?? ""}`.trim()} style={{ paddingHorizontal: compact ? space[3] : space[4], paddingTop: space[3], gap: space[1] }}>
            {hint.identifier ? <Text style={{ color: colors.textMuted, ...font.label, fontWeight: weight.semibold }}>{hint.identifier}</Text> : null}
            {hint.title ? <Text style={{ color: colors.text, ...font.title, fontWeight: weight.semibold }}>{hint.title}</Text> : null}
          </View>
        ) : null}
        {issue.error ? <Text style={{ ...font.body, padding: space[6], color: colors.danger }}>{hostErrorMessage(issue.error.message, hosts?.label(source.hostId))}</Text> : <TicketSkeleton theme={theme} />}
      </View>
    );
  }

  const properties = <TicketProperties theme={theme} compact={compact} issue={data} runs={runs} waiting={waitingRuns} now={now} request={fieldRequest} />;
  const children = activity.data?.children ?? [];

  const column: ReactNode = (
    <View ref={contentRef} style={{ gap: space[5] }}>
      <TicketHeading
        theme={theme}
        compact={compact}
        issueId={data.id}
        title={data.title}
        description={data.description}
        onTitleLayout={(event) => {
          const { y, height } = event.nativeEvent.layout;
          geometry.current.titleBottom = padTop + y + height;
          update();
        }}
      />

      {compact && (
        <View style={{ borderRadius: radii.lg, borderWidth: 1, borderColor: colors.border }}>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={propertiesOpen ? "Hide properties" : "Show properties"}
            accessibilityState={{ expanded: propertiesOpen }}
            onPress={() => setPropertiesOpen(!propertiesOpen)}
            style={{ flexDirection: "row", alignItems: "center", gap: space[2], minHeight: heights.tap, paddingHorizontal: space[3] }}
          >
            <Text style={{ color: colors.text, ...font.label, fontWeight: weight.medium }}>Properties</Text>
            <StatusIcon theme={theme} category={data.statusCategory} size={iconSize.sm} />
            <Text numberOfLines={1} style={{ flex: 1, color: colors.textMuted, ...font.label }}>
              {data.statusName} · {data.assigneeName ?? "Unassigned"}
            </Text>
            <Icon name={propertiesOpen ? "ChevronUp" : "ChevronDown"} size={iconSize.md} color={colors.textMuted} />
          </Pressable>
          {propertiesOpen && <View style={{ paddingHorizontal: space[3], paddingBottom: space[3] }}>{properties}</View>}
        </View>
      )}

      {children.length > 0 && (
        <View style={{ gap: space[2] }}>
          <Text style={{ color: colors.text, ...font.heading, fontWeight: weight.semibold }}>Sub-issues</Text>
          <View style={{ borderRadius: radii.lg, borderWidth: 1, borderColor: colors.border }}>
            {children.map((child, index) => (
              <Pressable
                key={child.id}
                accessibilityRole="button"
                accessibilityLabel={`Open sub-issue ${child.identifier}`}
                disabled={!onOpenIssue}
                onPress={() => onOpenIssue?.(child.id, child.identifier)}
                style={({ pressed }) => ({
                  flexDirection: "row",
                  alignItems: "center",
                  gap: space[2],
                  minHeight: heights.listRow,
                  paddingHorizontal: space[3],
                  borderTopWidth: index === 0 ? 0 : 1,
                  borderTopColor: colors.divider,
                  backgroundColor: pressed ? colors.pressed : "transparent",
                })}
              >
                <StatusIcon theme={theme} category={child.statusCategory} label={child.statusName} size={iconSize.sm} />
                <Text style={{ color: colors.textMuted, ...font.caption }}>{child.identifier}</Text>
                <Text numberOfLines={1} style={{ flex: 1, color: colors.text, ...font.body }}>
                  {child.title}
                </Text>
                <Text style={{ color: colors.textMuted, ...font.caption }}>{child.statusName}</Text>
              </Pressable>
            ))}
          </View>
        </View>
      )}

      <TicketPrs theme={theme} issueId={data.id} onOpenPr={onOpenPr} />
      <TicketWorkspaces theme={theme} compact={compact} issueId={data.id} identifier={data.identifier} />
      <TicketCommand theme={theme} compact={compact} issueId={data.id} identifier={data.identifier} focusRequest={commandRequest} />

      {(comments.isPending || activity.isPending) && <TicketSkeleton theme={theme} />}
      {comments.error && (highlightCommentId || !pages.isFetchNextPageError) && <Text style={{ ...font.body, color: colors.danger }}>{comments.error.message}</Text>}
      {activity.error && <Text style={{ ...font.body, color: colors.danger }}>{activity.error.message}</Text>}
      {!highlightCommentId && order === "latest" && pages.hasNextPage && moreComments("Load older comments")}
      {commentData && activity.data && (
        <StopUnavailable.Provider value={activity.data.stop && !activity.data.stop.available ? activity.data.stop.reason : null}>
        <WaitingRuns.Provider value={waitingRuns}>
        <TicketActivity
          theme={theme}
          compact={compact}
          issueId={data.id}
          identifier={data.identifier}
          items={items}
          targets={targets}
          runs={runs}
          pending={pending}
          outbox={outbox}
          agents={agents}
          now={now}
          highlightCommentId={highlightCommentId}
          onHighlightLayout={scrollToHighlight}
          latestItem={latest}
          latestRef={latestRef}
          onLatestLayout={measureLatest}
          followId={following}
          followRef={followRef}
          onFollowLayout={measureFollow}
          itemRef={itemRef}
          onItemLayout={keepAnchor}
          onQueued={startFollow}
          liveRowRef={liveRowRef}
          onLiveLayout={measureLive}
          settling={settledRuns.settling}
          windowFrom={order === "latest" ? "end" : "start"}
        />
        </WaitingRuns.Provider>
        </StopUnavailable.Provider>
      )}
      {!highlightCommentId && order === "oldest" && pages.hasNextPage && moreComments("Load more comments")}
    </View>
  );

  const composer = (
    <View style={{ width: "100%", maxWidth: compact ? undefined : panels.content, alignSelf: "center", paddingHorizontal: compact ? space[2] : space[8], paddingTop: space[2], paddingBottom: compact ? space[2] : space[4] }}>
      {activity.data?.permissions?.length ? (
        <View style={{ marginBottom: space[2] }}>
          <TicketPermissions theme={theme} compact={compact} issueId={data.id} permissions={activity.data.permissions} />
        </View>
      ) : null}
      <Composer theme={theme} issueId={data.id} identifier={data.identifier} parentId={null} agents={agents} placeholder="Leave a comment…" accessibilityLabel="Comment" onQueued={(id) => startFollow(id, true)} onSent={onCommentSent} focusRequest={replyRequest} />
    </View>
  );

  return (
    <KeyboardAwareView style={{ flex: 1, backgroundColor: colors.page }}>
      {header}
      {rapid}
      <View style={{ flex: 1, flexDirection: "row", minHeight: 0 }} onLayout={compact ? undefined : (event) => setPageWidth(Math.round(event.nativeEvent.layout.width))}>
        <View style={{ flex: 1, minWidth: 0 }}>
          <View style={{ flex: 1, minHeight: 0 }}>
            <KeyboardAwareScrollView
              ref={scrollRef}
              style={{ flex: 1 }}
              contentContainerStyle={{ paddingHorizontal: compact ? space[3] : space[8], paddingTop: padTop, paddingBottom: Math.max(space[6], fabInset) }}
              refreshControl={<RefreshControl refreshing={refreshing} onRefresh={refresh} tintColor={colors.textMuted} />}
              scrollEventThrottle={32}
              onScroll={(event) => {
                const y = event.nativeEvent.contentOffset.y;
                const previousY = geometry.current.y;
                geometry.current.y = y;
                const now = Date.now();
                const result = scrollEvent(auto.current, now);
                if (result.user || (y > 0 && (!restore.current || now > restore.current.until))) rememberScroll(scrollKey, y, geometry.current.content);
                if (result.user) restore.current = null;
                // A scroll of the user's (wheel, drag, keys, the browser keeping the caret in view)
                // ends anything the page was finishing. A layout event that leaves the viewport at
                // the top must not cancel a jump that is still waiting for activity.
                if (result.user && !(y === 0 && previousY === 0)) {
                  auto.current = result.state;
                  initialDone.current = true;
                  userScrollAt.current = now;
                }
                captureAnchor();
                update();
              }}
              onScrollBeginDrag={() => {
                auto.current = cancel(auto.current);
                initialDone.current = true;
                userScrollAt.current = Date.now();
              }}
              onLayout={(event) => {
                geometry.current.viewport = event.nativeEvent.layout.height;
                update();
                measureLatest();
                measureFollow();
              }}
              onContentSizeChange={(_width, height) => {
                geometry.current.content = height;
                const wanted = restore.current;
                const target = wanted ? Math.round(wanted.fraction * height) : 0;
                if (wanted && Date.now() < wanted.until && height >= target + geometry.current.viewport && Math.abs(geometry.current.y - target) > 4) scrollTo(target, false);
                measureLatest();
                measureLive();
                measureFollow();
                keepAnchor();
              }}
            >
              <View style={{ width: "100%", maxWidth: compact ? undefined : COLUMN_MAX_WIDTH, alignSelf: "center" }}>{column}</View>
            </KeyboardAwareScrollView>
            {barFloats ? <View style={{ position: "absolute", top: 0, left: 0, right: 0 }}>{bar}</View> : null}
          </View>
          {/* The phone's floating chat button stays above all three (chat-host.tsx). */}
          <ChatFabClearance>
            <Fade show={floating.offscreen || (!highlightCommentId && order === "oldest" && pages.hasNextPage)} appear>
              <JumpToLatest theme={theme} compact={compact} unseen={floating.unseen} onPress={() => scrollOnTap("latest")} />
            </Fade>
            {footer ?? <UndoToastRow theme={theme} compact={compact} onReopen={() => {}} />}
            <View style={{ borderTopWidth: compact ? 1 : 0, borderTopColor: colors.divider }}>{composer}</View>
          </ChatFabClearance>
        </View>
        {!compact && panelOpen && (
          <View style={{ width: PANEL_WIDTH, borderLeftWidth: 1, borderLeftColor: colors.divider, backgroundColor: colors.page }}>
            <KeyboardAwareScrollView style={{ flex: 1 }} contentContainerStyle={{ padding: space[4], gap: space[1] }}>
              <Text style={{ color: colors.text, ...font.label, fontWeight: weight.medium, minHeight: heights.button, paddingTop: space[1] }}>Properties</Text>
              {properties}
            </KeyboardAwareScrollView>
          </View>
        )}
      </View>
    </KeyboardAwareView>
  );
}
