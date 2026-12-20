import { countRender } from "./perf";
import type { PluginTheme } from "@getpaseo/plugin";
import { useRpc, useKey, useSource } from "./source";
import { ConfirmButtons } from "./pr-ui";
import { Icon, Loading, useToast } from "@getpaseo/plugin/client/ui";
import { Modal } from "./modal";
import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { createContext, memo, useContext, useEffect, useRef, useState, type ReactNode, type RefObject } from "react";
import { Platform, Pressable, Text, View } from "react-native";
import { cancelRunRpc, commentRepliesRpc, runTranscriptRpc, type Comment, type CommentCursor, type RunEntry, type Thread } from "../shared/contracts";
import { Composer } from "./ticket-composer";
import { useIsLocal } from "./local";
import { commentRunHint, itemWeight, runDuration, runOutcome, runRowModel, WAITING_HINT, type TimelineItem, type TimelineLine } from "./ticket-timeline";
import { Arrive, Collapse, Fade, Spinner, useArrivals, useWebHover } from "./motion-views";
import { duration } from "./motion";
import type { Settled } from "./run-settle";
import type { OutboxEntry } from "./outbox";
import { PendingCard, PendingComment, useRecentlySent } from "./outbox-view";
import { timeAgo } from "./format";
import { useProgressiveWindow, type WindowFrom } from "./progressive";
import { offscreenSkip } from "./offscreen";
import { Avatar } from "./avatar";
import { TapTarget } from "./tap-target";
import { avatarSize, font, heights, iconSize, mono, radii, space, weight } from "./tokens";
import { paletteOf } from "./palette";
import { LinkedMarkdown } from "./link-chips";
import { useLinkScope } from "./link-chips";
import { commentWebUrl } from "../shared/web-links";
import { canCopy, copy, useFlash } from "./share";
import { QueuedButtons, QueuedNote, useQueuedState, type QueuedTarget } from "./queued-comment";
import type { queuedTargets } from "../shared/queued-comment";

// Off screen the browser skips drawing a thread or a group of lines (client/offscreen.ts).
const COMMENT_SKIP = offscreenSkip(160, 4);
const LINES_SKIP = offscreenSkip(28, 4);

// Named fonts first on web: a bare `monospace` can resolve to a font with no Latin glyphs on Linux.
const MONO = Platform.select({ ios: "Menlo", android: "monospace", default: 'ui-monospace, SFMono-Regular, Menlo, Consolas, "Liberation Mono", "DejaVu Sans Mono", monospace' });
const TRANSCRIPT_REFRESH_MS = 4_000;
const TRANSCRIPT_SHOWN = 40;

const EVENT_ICONS: Record<string, string> = {
  created: "CirclePlus",
  status_changed: "CircleDot",
  priority_changed: "SignalHigh",
  assignee_changed: "UserRound",
  title_changed: "Pencil",
  description_updated: "FileText",
  start_date_changed: "CalendarDays",
  due_date_changed: "CalendarDays",
};

const RUN_ICONS: Record<string, string> = { completed: "CircleCheck", failed: "CircleX", cancelled: "CircleSlash" };

// Why Stop can't work on this ticket's host (a local connection whose daemon the plugin can't
// identify), or null. The ticket page provides it from the activity answer.
export const StopUnavailable = createContext<string | null>(null);

// The runs in flight whose agent waits on you for a permission (local connections, issue #157): their
// row and the line under their comment say so, still, as the header does. The ticket page provides it.
export const WaitingRuns = createContext<ReadonlySet<string>>(new Set());

interface ActivityProps {
  theme: PluginTheme;
  compact: boolean;
  issueId: string;
  identifier: string;
  items: TimelineItem[];
  targets: ReturnType<typeof queuedTargets>;
  // Every run of the ticket, for what each comment started ("Queued · …").
  runs: RunEntry[];
  // Your comments on this ticket not yet among its comments (client/outbox.ts), and the whole outbox
  // (an entry can wait behind a failed one).
  pending: OutboxEntry[];
  outbox: OutboxEntry[];
  agents: { id: string; name: string }[];
  now: number;
  highlightCommentId?: string;
  onHighlightLayout?(target: View): void;
  // Measure the newest comment or run itself, even when it sits inside a long thread card.
  latestItem?: { id: string; key: string } | null;
  latestRef?: RefObject<View | null>;
  onLatestLayout?(): void;
  // Your comment the page scrolls to after you send it (client/ticket-scroll.ts `followOffset`): its
  // outbox id, the ref its view gets and a call when it is laid out. `onQueued` runs when a reply
  // box queues a reply.
  followId?: string | null;
  followRef?: RefObject<View | null>;
  onFollowLayout?(): void;
  onQueued?(id: string): void;
  // Every timeline item's view (null when it goes) and a call when it is laid out, so the page can
  // keep the one being read still when something above it changes height (client/auto-scroll.ts).
  itemRef?(id: string, view: View | null): void;
  onItemLayout?(id: string): void;
  // Each live run row's view (null when it goes), so the page can hide the header's working chip
  // while a live row is on screen; `onLiveLayout` runs when one is laid out.
  liveRowRef?(runId: string, view: View | null): void;
  onLiveLayout?(): void;
  // Runs that just finished, still drawn as live rows while they settle (client/run-settle.ts).
  settling?: ReadonlyMap<string, Settled>;
  // Which end of a long timeline draws first (client/progressive.ts): where the page opens.
  windowFrom?: WindowFrom;
}

// The Activity section: event lines (grouped, older groups collapsed), comment cards with their own
// reply box, and a live row for each run in flight.
export function TicketActivity({ theme, compact, issueId, identifier, items, targets, runs, pending, outbox, agents, now, highlightCommentId, onHighlightLayout, latestItem, latestRef, onLatestLayout, followId, followRef, onFollowLayout, onQueued, itemRef, onItemLayout, liveRowRef, onLiveLayout, settling, windowFrom = "all" }: ActivityProps) {
  countRender("TicketActivity");
  const colors = paletteOf(theme);
  const local = useIsLocal();
  const waiting = useContext(WaitingRuns);
  const sent = useRecentlySent(outbox);
  // Comments and activity that come in while the page is open fade and rise into place (issue #104);
  // what was there when it opened, and your own comment replacing its pending card, just show.
  const arrived = useArrivals(items.flatMap((item) => (item.kind === "thread" ? [item.id, ...item.thread.replies.map((reply) => reply.id)] : [item.id])));
  const liveRow = (run: RunEntry, node: ReactNode, key?: string, style?: { marginTop: number }) => {
    const newest = latest?.key === `live:${run.id}`;
    return (
      <View
        key={key}
        ref={(view) => {
          liveRowRef?.(run.id, view);
          if (newest && latestRef) latestRef.current = view;
        }}
        collapsable={false}
        onLayout={() => {
          onLiveLayout?.();
          if (newest) onLatestLayout?.();
        }}
        style={style}
      >
        {node}
      </View>
    );
  };
  const follow = (entry: OutboxEntry, node: ReactNode) =>
    entry.id === followId && followRef ? (
      <View ref={followRef} collapsable={false} onLayout={onFollowLayout}>
        {node}
      </View>
    ) : (
      node
    );
  const threadIds = new Set(items.flatMap((item) => (item.kind === "thread" ? [item.thread.root.id] : [])));
  // Replies wait in their thread's card; comments (and replies to a thread not shown) at the end.
  const loose = pending.filter((entry) => !entry.parentId || !threadIds.has(entry.parentId));
  // Your newest waiting comment is the newest thing on the page.
  const latestPending = loose.at(-1);
  const latest = latestPending ? null : latestItem;
  // A long timeline draws the end the page opens on first and the rest while idle (performance
  // round 3); a link to one comment draws it all. Opened at the top, the first draw is sized by what
  // the items cost (code blocks), so a ticket opened again paints its title quickly; opened at the
  // latest update it keeps the plain count, which measured faster to the newest comment on a phone.
  const shown = useProgressiveWindow(
    items.map((item) => item.id),
    highlightCommentId ? "all" : windowFrom,
    `${issueId}:${windowFrom}`,
    true,
    windowFrom === "start" ? (index) => itemWeight(items[index]!) : undefined,
  );
  const agentsKey = agents.map((agent) => `${agent.id}:${agent.name}`).join(",");
  return (
    <View style={{ gap: space[3] }}>
      <Text style={{ color: colors.text, ...font.heading, fontWeight: weight.semibold }}>Activity</Text>
      {items.length === 0 && loose.length === 0 && <Text style={{ ...font.body, color: colors.textMuted }}>No activity yet.</Text>}
      {items.slice(shown.first, shown.last + 1).map((item) => {
        // Every item has the same wrapper, newest or not: one that becomes (or stops being) the
        // newest keeps its view, so an open reply box in it keeps its text, its focus and its place.
        const newest = item.id === latest?.id;
        const hasHighlight = item.kind === "thread" && highlightCommentId &&
          (item.thread.root.id === highlightCommentId || item.thread.replies.some((reply) => reply.id === highlightCommentId));
        return (
          <View
            key={item.id}
            ref={(view) => itemRef?.(item.id, view)}
            collapsable={false}
            // The browser can skip laying out off-screen cards, except when we need to measure
            // a scroll target within one.
            style={newest || hasHighlight ? undefined : item.kind === "thread" ? COMMENT_SKIP : item.kind === "lines" ? LINES_SKIP : undefined}
            onLayout={() => {
              onItemLayout?.(item.id);
              if (newest) onLatestLayout?.();
            }}
          >
            <Arrive animate={arrived.has(item.id) && !sent.has(item.id)}>{activityItem(item)}</Arrive>
          </View>
        );
      })}
      {loose.map((entry) =>
        entry.id === latestPending?.id && latestRef ? (
          <View key={entry.id} ref={latestRef} collapsable={false} onLayout={onLatestLayout}>
            {follow(entry, <PendingCard theme={theme} entry={entry} all={outbox} />)}
          </View>
        ) : (
          <View key={entry.id}>{follow(entry, <PendingCard theme={theme} entry={entry} all={outbox} />)}</View>
        ),
      )}
    </View>
  );

  function activityItem(item: TimelineItem) {
        if (item.kind === "lines") return <LinesGroup key={item.id} theme={theme} issueId={issueId} lines={item.lines} startCollapsed={item.collapsed} now={now} latestRef={item.id === latest?.id ? latestRef : undefined} onLatestLayout={onLatestLayout} />;
        if (item.kind === "live") return liveRow(item.run, <LiveRunRow theme={theme} compact={compact} issueId={issueId} run={item.run} now={now} settled={settling?.get(item.run.id)} />, item.id);
        const threadPending = pending.filter((entry) => entry.parentId === item.thread.root.id);
        const comments = [item.thread.root, ...item.thread.replies];
        // What the card shows beyond its thread, as one string: it draws again only when this, the
        // thread or its runs and waiting replies change (performance round 3).
        const signature = [
          ...comments.map((comment) => `${comment.id}|${commentRunHint(comment.id, runs, local, waiting) ?? ""}|${sent.has(comment.id) ? 1 : 0}|${timeAgo(comment.createdAt, { now, ago: true })}|${JSON.stringify(targets.get(comment.id)?.actions)}|${targets.get(comment.id)?.last ? "last" : ""}`),
          ...item.live.map((run) => `${run.id}|${settling?.get(run.id) ? "settling" : ""}`),
          item.live.length ? String(now) : "",
          threadPending.some((entry) => entry.id === followId) ? `follow:${followId}` : "",
          agentsKey,
        ].join("\n");
        return (
          <CommentCard
            key={item.id}
            settling={settling}
            arrived={arrived}
            theme={theme}
            issueId={issueId}
            identifier={identifier}
            thread={item.thread}
            live={item.live}
            compact={compact}
            runs={runs}
            pending={threadPending}
            outbox={outbox}
            agents={agents}
            now={now}
            highlightCommentId={highlightCommentId}
            onHighlightLayout={onHighlightLayout}
            latestKey={item.id === latest?.id ? latest.key : undefined}
            latestRef={latestRef}
            onLatestLayout={onLatestLayout}
            sent={sent}
            follow={follow}
            liveRow={liveRow}
            onQueued={onQueued}
            signature={signature}
            targets={targets}
          />
        );
  }
}

function LinesGroup({ theme, issueId, lines, startCollapsed, now, latestRef, onLatestLayout }: { theme: PluginTheme; issueId: string; lines: TimelineLine[]; startCollapsed: boolean; now: number; latestRef?: RefObject<View | null>; onLatestLayout?: () => void }) {
  const colors = paletteOf(theme);
  const [expanded, setExpanded] = useState(false);
  const open = !startCollapsed || expanded;
  return (
    <View style={{ gap: space[2], paddingHorizontal: space[1] }}>
      {startCollapsed && (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={`${open ? "Hide" : "Show"} ${lines.length} activities`}
          accessibilityState={{ expanded: open }}
          onPress={() => setExpanded(!expanded)}
          hitSlop={4}
          style={{ flexDirection: "row", alignItems: "center", gap: space[1.5], alignSelf: "flex-start" }}
        >
          <Icon name={open ? "ChevronDown" : "ChevronRight"} size={iconSize.sm} color={colors.textMuted} />
          <Text style={{ color: colors.textMuted, ...font.label }}>{lines.length} activities</Text>
        </Pressable>
      )}
      {open && lines.map((line, index) => {
        const target = latestRef && index === lines.length - 1;
        return <Line key={line.id} theme={theme} issueId={issueId} line={line} now={now} latestRef={target ? latestRef : undefined} onLatestLayout={target ? onLatestLayout : undefined} />;
      })}
    </View>
  );
}

function Line({ theme, issueId, line, now, latestRef, onLatestLayout }: { theme: PluginTheme; issueId: string; line: TimelineLine; now: number; latestRef?: RefObject<View | null>; onLatestLayout?: () => void }) {
  const colors = paletteOf(theme);
  const [transcript, setTranscript] = useState(false);
  const icon = line.kind === "event" ? (EVENT_ICONS[line.event.action] ?? "Activity") : (RUN_ICONS[line.run.status] ?? "Circle");
  const tint = line.kind === "run" && line.run.status === "failed" ? colors.danger : colors.textMuted;
  const actor = line.kind === "event" ? line.event.actorName : line.run.agentName;
  const text = line.kind === "event" ? line.event.text : runOutcome(line.run);
  const body = (
    <View ref={latestRef} collapsable={false} onLayout={onLatestLayout} style={{ flexDirection: "row", alignItems: "center", gap: space[2] }}>
      <Icon name={icon} size={iconSize.sm} color={tint} />
      <Text style={{ flex: 1, color: colors.textMuted, ...font.label }}>
        <Text style={{ color: colors.text, fontWeight: weight.medium }}>{actor}</Text> {text}
        <Text> · {timeAgo(line.at, { now, ago: true })}</Text>
      </Text>
      {line.kind === "run" && <Icon name={transcript ? "ChevronDown" : "ChevronRight"} size={iconSize.sm} color={colors.textMuted} />}
    </View>
  );
  if (line.kind === "event") return body;
  return (
    <View style={{ gap: space[2] }}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={`${transcript ? "Hide" : "Show"} transcript of ${line.run.agentName}'s run`}
        accessibilityState={{ expanded: transcript }}
        onPress={() => setTranscript(!transcript)}
      >
        {body}
      </Pressable>
      {transcript && <Transcript theme={theme} issueId={issueId} runId={line.run.id} live={false} />}
    </View>
  );
}

type CommentViewProps = { theme: PluginTheme; comment: Comment; now: number; highlighted: boolean; small: boolean; hint: string | null; justSent: boolean; emoji?: string | null; link?: string | null; queued?: QueuedTarget | null; compact?: boolean };

const sameQueued = (a: QueuedTarget | null | undefined, b: QueuedTarget | null | undefined) =>
  a === b || (Boolean(a) && Boolean(b) && a!.last === b!.last && a!.issueId === b!.issueId && JSON.stringify(a!.actions) === JSON.stringify(b!.actions));

// A comment draws again only when what it shows changes: its fields, its flags, or the minute its
// time reads (performance round 3: a thread of hundreds of comments used to draw every one of them
// on each live update and every second a run was in flight).
export const CommentView = memo(CommentViewBody, (a, b) =>
  a.theme === b.theme &&
  a.highlighted === b.highlighted &&
  a.small === b.small &&
  a.hint === b.hint &&
  a.justSent === b.justSent &&
  a.emoji === b.emoji &&
  a.link === b.link &&
  a.compact === b.compact &&
  sameQueued(a.queued, b.queued) &&
  sameComment(a.comment, b.comment) &&
  timeAgo(a.comment.createdAt, { now: a.now, ago: true }) === timeAgo(b.comment.createdAt, { now: b.now, ago: true }),
);

function sameComment(a: Comment, b: Comment): boolean {
  return a === b || (a.id === b.id && a.authorName === b.authorName && a.authorIsAgent === b.authorIsAgent && a.content === b.content && a.files === b.files && a.createdAt === b.createdAt);
}

function CommentViewBody({ theme, comment, now, highlighted, small, hint, justSent, emoji, link, queued, compact = false }: CommentViewProps) {
  countRender("Comment");
  const colors = paletteOf(theme);
  // After the up arrow (issue #188): one quiet line saying what happened, in place of the hint.
  const { note } = useQueuedState(comment.id);
  // "Copy link to comment" (issue #127): Multica's address for the comment, its ticket's with
  // #comment-<id>. The confirmation takes the place of the time's line end, like "Sent".
  const copied = useFlash();
  return (
    <View style={{ flexDirection: "row", gap: space[2], padding: highlighted ? space[1.5] : 0, margin: highlighted ? -space[1.5] : 0, borderRadius: radii.md, backgroundColor: highlighted ? colors.selected : "transparent" }}>
      <Avatar theme={theme} name={comment.authorName} emoji={emoji} agent={comment.authorIsAgent} size={small ? avatarSize.sm : avatarSize.md} />
      <View style={{ flex: 1, gap: space[1], minWidth: 0 }}>
        {/* Multica's comment header: the name 14/20 medium, then the time 13/18 muted. */}
        <View style={{ flexDirection: "row", alignItems: "flex-start", gap: space[2] }}>
        <Text style={{ flex: 1, color: colors.textMuted, ...font.label, minHeight: small ? avatarSize.sm : avatarSize.md, paddingTop: small ? 0 : space[0.5] }}>
          <Text style={{ color: colors.text, ...font.body, fontWeight: weight.medium }}>{comment.authorName}</Text> · {timeAgo(comment.createdAt, { now, ago: true })}
          {/* For a moment after your comment is sent: a quiet check on the line it already has, so the
              row keeps its height when it goes. */}
          {justSent ? <Text accessibilityLabel="Sent">{"  ✓ Sent"}</Text> : null}
          {copied.shown ? <Text accessibilityLabel={copied.shown}>{`  ✓ ${copied.shown}`}</Text> : null}
        </Text>
        {link ? (
          <TapTarget size={heights.iconButton} label={`Copy link to ${comment.authorName}'s comment`} onPress={() => void copy(link).then((done) => copied.flash(done ? "Link copied" : "Couldn't copy"))} face={(pressed) => ({ borderRadius: radii.sm, backgroundColor: pressed ? colors.pressed : "transparent" })}>
            <Icon name="Link" size={iconSize.sm} color={colors.textMuted} />
          </TapTarget>
        ) : null}
        </View>
        <LinkedMarkdown theme={theme} files={comment.files}>{comment.content}</LinkedMarkdown>
        {note ? (
          <QueuedNote theme={theme} text={note} />
        ) : hint ? (
          // What Multica did with the comment: the run it queued for an agent, as `issue runs` shows it.
          // A comment of yours still waiting has Edit, the up arrow and Cancel at its end (issue #188).
          // On a phone the buttons go under the line, from its start: the line stays whole and the
          // floating chat button at the right edge never covers them.
          <View style={{ flexDirection: compact && queued ? "column" : "row", alignItems: compact && queued ? "flex-start" : "center", gap: compact && queued ? space[2] : space[1.5], marginTop: space[0.5] }}>
            <View accessibilityLabel={hint} style={{ flex: compact && queued ? undefined : 1, alignSelf: compact && queued ? "stretch" : undefined, minWidth: 0, flexDirection: "row", alignItems: "center", gap: space[1.5] }}>
              <Icon name={hint.startsWith("Queued") ? "Clock" : hint.endsWith(WAITING_HINT) ? "ShieldAlert" : "Bot"} size={iconSize.sm} color={hint.endsWith(WAITING_HINT) ? colors.warning : colors.textMuted} />
              <Text style={{ flex: 1, color: hint.endsWith(WAITING_HINT) ? colors.warningText : colors.textMuted, ...font.caption }}>{hint}</Text>
            </View>
            {queued ? <QueuedButtons theme={theme} target={queued} compact={compact} /> : null}
          </View>
        ) : null}
      </View>
    </View>
  );
}

interface CommentCardProps {
  live: RunEntry[];
  compact: boolean;
  theme: PluginTheme;
  issueId: string;
  identifier: string;
  thread: Thread;
  runs: RunEntry[];
  pending: OutboxEntry[];
  outbox: OutboxEntry[];
  agents: { id: string; name: string }[];
  now: number;
  highlightCommentId?: string;
  onHighlightLayout?(target: View): void;
  latestKey?: string;
  latestRef?: RefObject<View | null>;
  onLatestLayout?(): void;
  // Comment ids sent from this device a moment ago.
  sent: ReadonlySet<string>;
  follow(entry: OutboxEntry, node: ReactNode): ReactNode;
  liveRow(run: RunEntry, node: ReactNode, key?: string, style?: { marginTop: number }): ReactNode;
  onQueued?(id: string): void;
  settling?: ReadonlyMap<string, Settled>;
  arrived?: ReadonlySet<string>;
  // Everything else the card shows, as TicketActivity sums it up (see there).
  signature: string;
  targets: ActivityProps["targets"];
}

const sameList = <T,>(a: readonly T[], b: readonly T[]) => a.length === b.length && a.every((item, index) => item === b[index]);

// A thread's card draws again only when its thread, its signature, its live runs or its waiting
// replies change; its callbacks read the page's refs, so new ones change nothing.
const CommentCard = memo(CommentCardBody, (a, b) =>
  a.theme === b.theme &&
  a.issueId === b.issueId &&
  a.identifier === b.identifier &&
  a.compact === b.compact &&
  a.thread === b.thread &&
  a.highlightCommentId === b.highlightCommentId &&
  a.latestKey === b.latestKey &&
  a.signature === b.signature &&
  sameList(a.live, b.live) &&
  sameList(a.pending, b.pending) &&
  (a.pending.length === 0 || a.outbox === b.outbox),
);

function CommentCardBody({ theme, issueId, identifier, thread, live, compact, runs, pending, outbox, agents, now, highlightCommentId, onHighlightLayout, latestKey, latestRef, onLatestLayout, sent, follow, liveRow, onQueued, settling, arrived, targets }: CommentCardProps) {
  const colors = paletteOf(theme);
  // Queued comments on a local connection reach the agent together (commentRunHint).
  const local = useIsLocal();
  const waiting = useContext(WaitingRuns);
  const linkScope = useLinkScope(useSource());
  const qk = useKey();
  const getReplies = useRpc(commentRepliesRpc);
  const [readingHistory, setReadingHistory] = useState(false);
  const history = useInfiniteQuery({
    queryKey: qk("comments", issueId, "replies", thread.root.id),
    queryFn: ({ pageParam }) => getReplies({ issueId, rootId: thread.root.id, before: pageParam }),
    initialPageParam: null as CommentCursor | null,
    initialData: () => thread.olderReplies ? {
      pages: [{ replies: thread.replies, next: thread.olderReplies }],
      pageParams: [null],
    } : undefined,
    getNextPageParam: (page) => page.next,
    enabled: readingHistory,
    staleTime: Infinity,
  });
  const recent = new Set(thread.replies.map((reply) => reply.id));
  const earlier = new Map<string, Comment>();
  // Pages arrive newest first, while the replies in each page are already in order.
  const pages = readingHistory ? history.data?.pages ?? [] : [];
  for (const page of [...pages].reverse()) {
    for (const reply of page.replies) if (!recent.has(reply.id)) earlier.set(reply.id, reply);
  }
  const comments = [thread.root, ...earlier.values(), ...thread.replies];
  const moreReplies = readingHistory ? history.hasNextPage : Boolean(thread.olderReplies);
  return (
    // Multica's comment card: 12 above and below, 16 at the sides, 12 px corners.
    <View style={{ gap: space[3], paddingVertical: space[3], paddingHorizontal: space[4], borderRadius: radii.xl, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.surface, ...colors.cardShadow }}>
      {comments.map((comment, index) => {
        const target = targets.get(comment.id);
        const highlighted = comment.id === highlightCommentId;
        const newest = latestKey === `comment:${comment.id}`;
        return (
          <View
            key={comment.id}
            ref={highlighted || newest ? (view) => {
              if (newest && latestRef) latestRef.current = view;
              if (highlighted && view) onHighlightLayout?.(view);
            } : undefined}
            collapsable={highlighted || newest ? false : undefined}
            onLayout={newest ? onLatestLayout : undefined}
            style={index > 0 ? { marginLeft: space[3], paddingLeft: space[3], borderLeftWidth: 2, borderLeftColor: colors.divider } : undefined}
          >
            <Arrive animate={index > 0 && Boolean(arrived?.has(comment.id)) && !sent.has(comment.id)}>
              <CommentView theme={theme} comment={comment} now={now} highlighted={highlighted} small={index > 0} hint={commentRunHint(comment.id, runs, local, waiting)} justSent={sent.has(comment.id)} link={canCopy ? commentWebUrl(linkScope, identifier, comment.id) : null} queued={target ? { issueId, identifier, ...target } : null} compact={compact} />
            </Arrive>
            {index === 0 && moreReplies && (
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Load older replies"
                disabled={history.isFetching}
                onPress={() => {
                  setReadingHistory(true);
                  void history.fetchNextPage();
                }}
                style={{ marginTop: space[2] }}
              >
                <Text style={{ color: colors.link, ...font.label }}>
                  {history.isFetchingNextPage ? "Loading replies…" : history.isFetchNextPageError ? "Retry loading replies" : "Load older replies"}
                </Text>
              </Pressable>
            )}
            {live
              .filter((run) => run.triggerCommentId === comment.id)
              .map((run) => (
                liveRow(run, <LiveRunRow theme={theme} compact={compact} issueId={issueId} run={run} now={now} settled={settling?.get(run.id)} />, run.id, { marginTop: space[2] })
              ))}
          </View>
        );
      })}
      {pending.map((entry) => (
        <View key={entry.id}>
          {follow(
            entry,
            <View style={{ marginLeft: space[3], paddingLeft: space[3], borderLeftWidth: 2, borderLeftColor: colors.divider }}>
              <PendingComment theme={theme} entry={entry} all={outbox} small />
            </View>,
          )}
        </View>
      ))}
      <Composer
        theme={theme}
        issueId={issueId}
        identifier={identifier}
        parentId={thread.root.id}
        compact={compact}
        agents={agents}
        placeholder="Leave a reply…"
        accessibilityLabel={`Reply to ${thread.root.authorName}`}
        onQueued={onQueued}
      />
    </View>
  );
}

// While a run is in flight: Multica's turning loader, the step it is on (the new step fades in when it
// changes) and the time ticking. When it finishes on screen it settles: the loader becomes a tick or a
// cross, the time stops, and after a moment the row folds away (client/run-settle.ts).
function LiveRunRow({ theme, compact, issueId, run, now, settled }: { theme: PluginTheme; compact: boolean; issueId: string; run: RunEntry; now: number; settled?: Settled }) {
  const colors = paletteOf(theme);
  const waiting = useContext(WaitingRuns).has(run.id);
  const live = runRowModel(run, now, waiting);
  const model = settled ? { state: "running" as const, elapsed: runDuration(run, now), step: settled === "completed" ? "Done" : settled === "cancelled" ? "Stopped" : "Failed" } : live;
  // The step only fades when it changes, not when the row first shows.
  const firstStep = useRef(model.step);
  const stepChanged = model.step !== firstStep.current;
  // Fold away for the last part of the settle.
  const [closing, setClosing] = useState(false);
  useEffect(() => {
    if (!settled) return setClosing(false);
    const timer = setTimeout(() => setClosing(true), duration.settle - duration.collapse);
    return () => clearTimeout(timer);
  }, [settled]);
  const [transcript, setTranscript] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const stopUnavailable = useContext(StopUnavailable);
  const toast = useToast();
  const hover = useWebHover();
  // A queued local comment is taken back out of the agent's queue, which needs no daemon.
  const cantStop = model.state === "queued" ? null : stopUnavailable;
  // Wrapped in a View: a one-line Text that is itself the flex child collapses to zero height on web.
  const step = (
    <View style={{ flex: compact ? undefined : 1, minWidth: 0 }}>
      <Fade key={model.step} show appear={stepChanged}>
      <Text
        numberOfLines={1}
        style={{
          color: model.state === "queued" ? colors.textMuted : model.state === "waiting" ? colors.warningText : colors.text,
          ...font.label,
          ...(model.state !== "running" || !run.latestStep ? {} : { fontFamily: MONO }),
        }}
      >
        {model.step}
      </Text>
      </Fade>
    </View>
  );
  const settledColour = settled === "completed" ? colors.success : settled === "cancelled" ? colors.textMuted : colors.danger;
  return (
    <Collapse open={!closing}>
    <View
      accessibilityLabel={`${run.agentName} ${settled ? (settled === "completed" ? "finished" : settled === "cancelled" ? "stopped" : "failed") : model.state === "queued" ? "queued" : model.state === "waiting" ? "is waiting on you" : "is working"}`}
      style={{ gap: space[2], padding: space[2.5], borderRadius: radii.lg, borderWidth: 1, borderColor: model.state === "queued" ? colors.queued : model.state === "waiting" ? colors.warning : settled ? settledColour : colors.working, backgroundColor: colors.surface, ...hover }}
    >
      <View style={{ flexDirection: "row", alignItems: "center", gap: space[2] }}>
        <Avatar theme={theme} name={run.agentName} agent size={24} />
        {/* The name gives way first, so the row's buttons stay inside its card however narrow. */}
        <Text numberOfLines={1} style={{ flexShrink: 1, minWidth: 0, ...font.body, color: colors.text, fontWeight: weight.semibold }}>{run.agentName}</Text>
        {model.state === "queued" ? (
          <Icon name="Clock" size={iconSize.sm} color={colors.textMuted} />
        ) : model.state === "waiting" && !settled ? (
          <Icon name="ShieldAlert" size={iconSize.sm} color={colors.warning} />
        ) : settled ? (
          <Fade show appear testID="run-settled">
            <Icon name={settled === "completed" ? "CircleCheck" : settled === "cancelled" ? "CircleStop" : "CircleX"} size={iconSize.sm} color={settledColour} />
          </Fade>
        ) : (
          <Spinner size={iconSize.sm} color={colors.working} />
        )}
        {compact ? <View style={{ flex: 1 }} /> : step}
        {model.elapsed && <Text style={{ color: colors.textMuted, ...font.label, fontVariant: ["tabular-nums"] }}>{model.elapsed}</Text>}
        {/* 26 × 26 drawn, 44 × 44 to tap (tap-target.tsx); the 18 between them keeps the two apart. */}
        <TapTarget
          size={26}
          label={transcript ? "Hide transcript" : "Show transcript"}
          state={{ expanded: transcript }}
          onPress={() => setTranscript(!transcript)}
          face={(pressed) => ({ borderRadius: radii.md, backgroundColor: transcript || pressed ? colors.pressed : "transparent" })}
        >
          <Icon name="ScrollText" size={iconSize.md} color={colors.textMuted} />
        </TapTarget>
        {settled ? null : <TapTarget
          size={26}
          label={cantStop ? "Stop run (not available)" : "Stop run"}
          state={cantStop ? { disabled: true } : undefined}
          onPress={() => (cantStop ? toast.show(cantStop) : setConfirming(true))}
          style={{ marginLeft: 18 - 9 }}
          face={(pressed) => ({ borderRadius: radii.md, backgroundColor: pressed ? colors.pressed : "transparent", opacity: cantStop ? 0.4 : 1 })}
        >
          <Icon name="Square" size={iconSize.md} color={cantStop ? colors.textMuted : colors.danger} />
        </TapTarget>}
      </View>
      {compact && step}
      {transcript && <Transcript theme={theme} issueId={issueId} runId={run.id} live />}
      <StopRunDialog theme={theme} compact={compact} issueId={issueId} run={run} open={confirming} onClose={() => setConfirming(false)} />
    </View>
    </Collapse>
  );
}

function StopRunDialog({ theme, compact, issueId, run, open, onClose }: { theme: PluginTheme; compact: boolean; issueId: string; run: RunEntry; open: boolean; onClose(): void }) {
  const qk = useKey();
  const colors = paletteOf(theme);
  const cancel = useRpc(cancelRunRpc);
  const queryClient = useQueryClient();
  const toast = useToast();
  const stop = useMutation({
    mutationFn: () => cancel({ issueId, runId: run.id }),
    onSuccess: () => {
      onClose();
      toast.show(`Stopped ${run.agentName}'s run.`, { variant: "success" });
      for (const key of ["activity", "comments", "issue"]) void queryClient.invalidateQueries({ queryKey: qk(key, issueId) });
      void queryClient.invalidateQueries({ queryKey: qk("issues") });
    },
    onError: (failure: Error) => toast.error(`Couldn't stop the run: ${failure.message}`),
  });
  return (
    <Modal title="Stop this run?" open={open} onOpenChange={(next) => !next && onClose()}>
      <Modal.Content>
        <Text style={{ ...font.body, color: colors.text }}>
          {run.status === "queued"
            ? `${run.agentName}'s queued run is cancelled before it starts.`
            : `${run.agentName} stops working on this ticket right away. Work it has not saved or posted is lost.`}
        </Text>
        <ConfirmButtons
          theme={theme}
          compact={compact}
          cancel={{ label: "Keep running", onPress: onClose }}
          confirm={{ label: stop.isPending ? "Stopping…" : "Stop run", accessibilityLabel: "Confirm stop run", destructive: true, disabled: stop.isPending, onPress: () => stop.mutate() }}
        />
      </Modal.Content>
    </Modal>
  );
}

function Transcript({ theme, issueId, runId, live }: { theme: PluginTheme; issueId: string; runId: string; live: boolean }) {
  const qk = useKey();
  const colors = paletteOf(theme);
  const getTranscript = useRpc(runTranscriptRpc);
  const [all, setAll] = useState(false);
  const transcript = useQuery({
    queryKey: qk("transcript", runId),
    queryFn: () => getTranscript({ issueId, runId }),
    refetchInterval: live ? TRANSCRIPT_REFRESH_MS : false,
  });
  const entries = transcript.data ?? [];
  const shown = all ? entries : entries.slice(-TRANSCRIPT_SHOWN);
  return (
    <View style={{ gap: space[1.5], padding: space[2.5], borderRadius: radii.lg, backgroundColor: colors.page, borderWidth: 1, borderColor: colors.border }}>
      {transcript.isPending && <Loading />}
      {transcript.error && <Text style={{ ...font.body, color: colors.danger }}>{transcript.error.message}</Text>}
      {transcript.data?.length === 0 && <Text style={{ ...font.body, color: colors.textMuted }}>No messages yet.</Text>}
      {shown.length < entries.length && (
        <Pressable accessibilityRole="button" accessibilityLabel="Show earlier messages" onPress={() => setAll(true)}>
          <Text style={{ color: colors.link, ...font.label }}>Show {entries.length - shown.length} earlier messages</Text>
        </Pressable>
      )}
      {shown.map((entry) =>
        entry.kind === "text" ? (
          <View key={entry.seq}>
            <LinkedMarkdown theme={theme}>{entry.text}</LinkedMarkdown>
          </View>
        ) : entry.kind === "tool" ? (
          <View key={entry.seq} style={{ flexDirection: "row", gap: space[1.5], alignItems: "flex-start" }}>
            <Icon name="ChevronRight" size={iconSize.sm} color={colors.link} />
            <Text style={{ flex: 1, color: colors.text, ...mono.base, fontFamily: MONO }}>
              <Text style={{ fontWeight: weight.semibold }}>{entry.tool ?? "Tool"}</Text>
              {entry.text ? `  ${entry.text}` : ""}
            </Text>
          </View>
        ) : (
          <Text key={entry.seq} numberOfLines={4} style={{ marginLeft: space[5], color: colors.textMuted, ...mono.base, fontFamily: MONO }}>
            {entry.text || "(no output)"}
          </Text>
        ),
      )}
    </View>
  );
}
