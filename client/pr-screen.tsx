import { usePullRefresh } from "./pull-refresh";
import type { PluginOpenScreenInput, PluginScreenProps } from "@getpaseo/plugin/client";
import { openExternalUrl } from "@getpaseo/plugin/client";
import { recordSource, sourceKey, sourceParams, useKey, useRpc, useSource } from "./source";
import { prDraftKey, readDraft, writeDraft } from "./drafts";
import { MovedScreen } from "./moved";
import { useOpener } from "./open-on";
import { movedByPicker } from "./routing";
import { RapidBanner, RapidBar, ticketNavigation, useRapid } from "./rapid-view";
import { activeInboxPage, useInboxActions, useFilteredInboxRows, useSplitInbox } from "./inbox-data";
import { INBOX_TICKET_SCOPE } from "./ticket-queue";
import { HeaderButton } from "./ticket-page";
import type { TicketNav } from "./rapid";
import type { Source } from "./source";
import { ScreenRoot } from "./screen-root";
import { ChatFabClearance, HeaderChatButton, useChatPage, useFabInset } from "./chat-panel";
import { useShortcut, useShortcutScope } from "./shortcut-runtime";
import { Icon, Loading } from "@getpaseo/plugin/client/ui";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useReducer, useRef, useState, type ReactNode } from "react";
import { Pressable, RefreshControl, Text, View } from "react-native";
import { issueRpc, prOpRunRpc, prPageRpc, type PrOp, type PrPage } from "../shared/contracts";
import { HostTag } from "./host-tag";
import { useOptionalShownHosts } from "./hosts";
import { availability, isStaleHead } from "../shared/pr-rules";
import { headChange, shortSha, type HeadChange } from "./pr-head";
import { CheckRow } from "./job-view";
import { ManageSheet, MergeBox, RerunFailed, type ManageMenuItem, type ManageView } from "./pr-actions";
import { KeyboardAwareScrollView, KeyboardAwareView } from "./keyboard";
import { DraftNotes, LineComposer, PendingBar } from "./pr-composer";
import { PrConversation, PrOutbox, QuickSend } from "./pr-conversation";
import { useDraft } from "./use-draft";
import { useStoredState } from "./use-stored";
import { KeptPlace, usePlaceRef, useKeptPlace } from "./kept-scroll";
import { justFlipped } from "./layout-flip";
import { PrOverview } from "./pr-overview-view";
import { SafeSection } from "./safe-render";
import { PrFiles } from "./pr-files";
import { INITIAL_REVIEW, pendingCount, reviewReducer, savingReview, type ReviewState } from "./pr-review-state";
import { SubmitReviewSheet } from "./pr-submit";
import { Button, MONO, Pill, prPageKey, usePrOp } from "./pr-ui";
import { ChecksBadge } from "./ticket-prs";
import type { PluginTheme } from "@getpaseo/plugin";
import { ISSUES_LIST, LIST_PARAM } from "./screen-title";
import { font, heights, iconSize, space, weight } from "./tokens";
import { paletteOf, type Palette } from "./palette";
import { ScreenBar } from "./screen-bar";

type Tab = "conversation" | "files" | "checks";

export function stateLook(pr: PrPage["pr"], colors: Palette): { label: string; color: string } {
  if (pr.state === "MERGED") return { label: "Merged", color: colors.merged };
  if (pr.state === "CLOSED") return { label: "Closed", color: colors.danger };
  if (pr.isDraft) return { label: "Draft", color: colors.textMuted };
  return { label: "Open", color: colors.success };
}

const DECISION: Record<string, string> = { APPROVED: "Approved", CHANGES_REQUESTED: "Changes requested", REVIEW_REQUIRED: "Review required" };

// The PR's header stays put while the tabs scroll, so it is also the context row (issue #57): the
// state, repository and number, the ticket it belongs to, and the host it lives on.
// `nav`: a phone's ‹ › (opened from the inbox or with Jump to next on), at the end of the first row.
// `back`: the wide screen's Back button, first in the row as on a ticket's header bar.
export function PrTitle({ theme, page, compact, ticketKey, hostTag, nav, back }: { theme: PluginTheme; page: PrPage; compact: boolean; ticketKey?: string | null; hostTag?: ReactNode; nav?: ReactNode; back?: ReactNode }) {
  const colors = paletteOf(theme);
  const { pr } = page;
  const look = stateLook(pr, colors);
  return (
    <View style={{ gap: space[1] }}>
      <View style={{ flexDirection: "row", alignItems: "center", gap: space[2], minHeight: compact ? undefined : heights.button }}>
        {compact ? null : back}
        <Pill theme={theme} label={look.label} color={look.color} filled />
        {/* A phone's header bar already names the repository and number. */}
        <Text numberOfLines={1} style={{ flex: 1, color: colors.textMuted, ...font.caption }}>
          {compact ? "" : `${pr.repo}#${pr.number}`}
          {ticketKey ? <Text accessibilityLabel={`For ticket ${ticketKey}`} style={{ color: colors.text, fontWeight: weight.semibold }}>{`${compact ? "" : "  ·  "}${ticketKey}`}</Text> : null}
        </Text>
        {hostTag}
        <Pressable accessibilityRole="link" accessibilityLabel="Open on GitHub" onPress={() => void openExternalUrl(pr.url)} hitSlop={6} style={{ flexDirection: "row", alignItems: "center", gap: space[1] }}>
          <Text style={{ color: colors.link, ...font.caption }}>GitHub</Text>
          <Icon name="ExternalLink" size={iconSize.xs} color={colors.link} />
        </Pressable>
        {nav}
        {/* The 24 px page padding less the 16 every other screen's top row has: the Chat button
            sits where it does on every screen. */}
        {compact ? null : <View style={{ marginRight: -space[2] }}><HeaderChatButton theme={theme} /></View>}
      </View>
      <Text numberOfLines={compact ? 2 : 3} style={{ color: colors.text, ...(compact ? font.heading : font.title), fontWeight: weight.semibold }}>
        {pr.title}
      </Text>
    </View>
  );
}

// Where Back goes on a PR of its own wide screen: the inbox's or a ticket's page it was opened
// from (it names the ticket), else the pull request list.
function backTarget(params: Record<string, string>, source: Source, opener: ReturnType<typeof useOpener>): { go(): void; label: string } {
  const issueId = params.issueId;
  if (issueId && params.from !== "prs" && params.from !== "search") {
    const scope = params.from === "inbox" ? INBOX_TICKET_SCOPE : "all";
    return { label: "Back to ticket", go: () => opener.open(source.hostId, { screenId: "issue", params: { issueId, scope, ...sourceParams(source) } }) };
  }
  return { label: "Back to pull requests", go: () => opener.open(opener.here, { screenId: "board", params: { section: "prs" } }) };
}

// ‹ › on a phone's PR title row, as on the ticket header: › in the accent colour with Jump to next on.
function NavButtons({ theme, navigation }: { theme: PluginTheme; navigation: TicketNav }) {
  return (
    <View style={{ flexDirection: "row", alignItems: "center", marginVertical: -6 }}>
      <HeaderButton theme={theme} compact icon="ChevronLeft" label={navigation.previous?.label ?? "Previous ticket"} disabled={!navigation.previous} onPress={() => navigation.previous?.go()} />
      <HeaderButton
        theme={theme}
        compact
        icon="ChevronRight"
        label={navigation.next?.label ?? (navigation.caughtUp ? "All caught up" : "Next ticket")}
        disabled={!navigation.next}
        tint={navigation.next?.accent ? paletteOf(theme).brand : undefined}
        onPress={() => navigation.next?.go()}
      />
    </View>
  );
}

const NO_SOURCES: Source[] = [];

export function PrDetails({ theme, page }: { theme: PluginTheme; page: PrPage }) {
  const colors = paletteOf(theme);
  const { pr } = page;
  const checks = page.checks.reduce(
    (sum, c) => ({ ...sum, [c.result]: sum[c.result] + 1 }),
    { passed: 0, skipped: 0, failed: 0, pending: 0 },
  );
  const decisionColor = pr.reviewDecision === "APPROVED" ? colors.success : pr.reviewDecision === "CHANGES_REQUESTED" ? colors.danger : colors.warningText;
  return (
    <View style={{ gap: space[1.5] }}>
      <Text style={{ color: colors.textMuted, ...font.caption }}>
        <Text style={{ color: colors.text, fontWeight: weight.semibold }}>{pr.author}</Text> {pr.state === "MERGED" ? "merged into" : pr.state === "CLOSED" ? "wanted to merge into" : "wants to merge into"} <Text style={{ fontFamily: MONO, color: colors.text }}>{pr.baseRef}</Text> from{" "}
        <Text style={{ fontFamily: MONO, color: colors.text }}>{pr.headRef}</Text>
      </Text>
      <View style={{ flexDirection: "row", alignItems: "center", gap: space[2.5], flexWrap: "wrap" }}>
        <Text style={{ color: colors.success, ...font.caption }}>+{pr.additions}</Text>
        <Text style={{ color: colors.danger, ...font.caption }}>−{pr.deletions}</Text>
        <Text style={{ color: colors.textMuted, ...font.caption }}>{pr.changedFiles} {pr.changedFiles === 1 ? "file" : "files"}</Text>
        <ChecksBadge theme={theme} checks={checks} />
        {pr.state === "OPEN" && pr.reviewDecision ? <Pill theme={theme} label={DECISION[pr.reviewDecision] ?? pr.reviewDecision} color={decisionColor} /> : null}
        {pr.autoMergeMethod ? <Pill theme={theme} label={`Auto-merge (${pr.autoMergeMethod})`} color={colors.brand} /> : null}
        {pr.labels.map((label) => (
          <Pill key={label.name} theme={theme} label={label.name} color={colors.textMuted} />
        ))}
      </View>
    </View>
  );
}

// At module scope, so typing in a review doesn't remount the tabs on every keystroke.
function TabButton({ theme, tab, onTab, value, label }: { theme: PluginTheme; tab: Tab; onTab(tab: Tab): void; value: Tab; label: string }) {
  const colors = paletteOf(theme);
  const selected = tab === value;
  return (
    <Pressable
      accessibilityRole="tab"
      accessibilityState={{ selected }}
      accessibilityLabel={`Show ${label}`}
      onPress={() => onTab(value)}
      style={{ paddingHorizontal: space[3], paddingVertical: space[2], borderBottomWidth: 2, borderBottomColor: selected ? colors.selectedBorder : "transparent" }}
    >
      <Text style={{ ...font.body, color: selected ? colors.text : colors.textMuted, fontWeight: selected ? weight.semibold : weight.regular }}>{label}</Text>
    </Pressable>
  );
}

// `host` is the Paseo host of the ticket the pull request belongs to; gh runs there.
type PrScreenProps = PluginScreenProps & { openScreen(input: PluginOpenScreenInput): void };

export function PrScreen(props: PrScreenProps) {
  const source = recordSource(props.params, props.host.id);
  if (movedByPicker(props.params, props.host.id)) {
    const { repo = "", number = "" } = props.params;
    return <MovedScreen {...props} screenId="pr" label={`${repo.split("/").pop()}#${number}`} draftKey={prDraftKey(sourceKey(source), repo, Number(number))} />;
  }
  return (
    <ScreenRoot screenHost={props.host.id} source={source} keys={{ theme: props.theme, compact: props.layout.compact }} chat={{ theme: props.theme, compact: props.layout.compact, params: props.params, openScreen: props.openScreen }}>
      <PrBody theme={props.theme} compact={props.layout.compact} params={props.params} openScreen={props.openScreen} />
    </ScreenRoot>
  );
}

// `onBack` (wide layouts): the PR shown in place of a section or ticket by the Multica screen, so its
// rail stays; without it a PR of its own screen works out where it was opened from (`backTarget`).
export function PrBody({ theme, compact, params, openScreen, onBack, backLabel }: { theme: PluginTheme; compact: boolean; params: Record<string, string>; openScreen(input: PluginOpenScreenInput): void; onBack?(): void; backLabel?: string }) {
  const qk = useKey();
  const colors = paletteOf(theme);
  const repo = params.repo ?? "";
  const number = Number(params.number);
  const issueId = params.issueId ?? null;
  const getPage = useRpc(prPageRpc);
  const runOp = useRpc(prOpRunRpc);
  const queryClient = useQueryClient();
  const key = prPageKey(qk, repo, number);
  const page = useQuery({ queryKey: key, queryFn: () => getPage({ repo, number }), enabled: Boolean(repo && number) });
  const pull = usePullRefresh(page.refetch);
  // The ticket's key for the header (usually cached: the PR was opened from the ticket).
  const getIssue = useRpc(issueRpc);
  const ticket = useQuery({ queryKey: qk("issue", issueId ?? ""), queryFn: () => getIssue({ id: issueId ?? "" }), enabled: Boolean(issueId) });
  const source = useSource();
  const hosts = useOptionalShownHosts();
  const hostTagShown = Boolean(hosts && (hosts.buttons.length > 1 || hosts.multi || source.hostId !== hosts.screenHost));
  // A link can name the tab (issue #126: /files, /checks, a comment's anchor). Otherwise the
  // Conversation tab, which opens on what needs you (issue #152, PrOverview). The last tab isn't
  // remembered: opening the next PR on Files would hide its failing checks and conflicts again.
  // Kept outside the component with the sheets, so a rotation shows the same tab and sheet (issue #187).
  const draftKey = prDraftKey(sourceKey(useSource()), repo, number);
  const [tab, setTab] = useStoredState<Tab>(`${draftKey}:tab`, params.tab === "files" || params.tab === "checks" ? params.tab : "conversation", { afterFlip: true });
  // Where the conversation or the checks were scrolled: the card at the top (kept-scroll.tsx).
  const place = useKeptPlace(`${draftKey}:place:${tab}`);
  // An unsent line comment or reply survives leaving the pull request (drafts.ts).
  const [review, dispatch] = useReducer(reviewReducer, undefined, () => ({ ...INITIAL_REVIEW, ...readDraft<Pick<ReviewState, "selection" | "composer" | "body">>(draftKey), sheet: justFlipped() && readDraft<boolean>(`${draftKey}:sheet`) === true }));
  useEffect(() => writeDraft(`${draftKey}:sheet`, review.sheet ? true : null), [draftKey, review.sheet]);
  useEffect(() => writeDraft(draftKey, review.composer && review.body.trim() ? { selection: review.selection, composer: review.composer, body: review.body } : null), [draftKey, review.composer, review.selection, review.body]);
  const opener = useOpener(openScreen);
  const back = compact ? null : onBack ? { go: onBack, label: backLabel ?? "Back" } : backTarget(params, source, opener);
  const threadOp = usePrOp(repo, number);
  const [manage, setManage] = useStoredState<{ open: boolean; view: ManageView }>(`${draftKey}:manage`, { open: false, view: "menu" }, { afterFlip: true });
  const [quick, setQuick] = useState(false);
  // A quick comment put back by the outbox's Edit reopens the box.
  const quickDraft = useDraft(`${prDraftKey(sourceKey(source), repo, number)}:quick`);
  useEffect(() => {
    if (quickDraft.text) setQuick(true);
  }, [Boolean(quickDraft.text)]);
  // Rapid review: "next" leaves the PR for the next ticket's page.
  const rapid = useRapid({
    currentId: issueId,
    jump: (target) => opener.open(target.source.hostId, { screenId: "issue", params: { issueId: target.issueId, scope: "all", ...sourceParams(target.source), ...(target.identifier ? { identifier: target.identifier } : {}), ...(compact ? { [LIST_PARAM]: ISSUES_LIST } : {}) } }),
    openBoard: opener.openBoard,
  });
  // A phone has no rapid bar: ‹ › sit on the title row, only for a PR opened from the inbox (its
  // order, or the tickets needing you with Jump to next on) or with Jump to next on. Opened from the
  // board or a ticket otherwise, there is no previous / next.
  const fromInbox = params.from === "inbox";
  const split = useSplitInbox();
  const list = useFilteredInboxRows(activeInboxPage(), compact && fromInbox && hosts ? hosts.shown : NO_SOURCES);
  const inboxRows = split ? list.rows : list.all;
  const { act } = useInboxActions();
  const inboxAt = inboxRows.findIndex((row) => row.issueId === issueId && row.hostId === source.hostId);
  const openRow = (by: number) => {
    const row = inboxRows[inboxAt + by];
    if (!row) return;
    if (row.unread) act(row, "read");
    opener.open(row.hostId, { screenId: "issue", params: { issueId: row.issueId, scope: INBOX_TICKET_SCOPE, ...sourceParams(row), identifier: row.identifier, title: row.title } });
  };
  const navigation =
    compact && issueId && (fromInbox || rapid.on)
      ? ticketNavigation(rapid, fromInbox && inboxAt >= 0 ? { previous: inboxAt > 0 ? () => openRow(-1) : null, next: inboxAt < inboxRows.length - 1 ? () => openRow(1) : null } : null)
      : null;
  const navShown = navigation && (navigation.previous || navigation.next || navigation.caughtUp) ? navigation : null;
  // The page the user has looked at. When a reload brings a new head commit (a push, or an op
  // refused because the branch moved), a notice says what changed until they acknowledge it.
  const [seen, setSeen] = useState<PrPage | null>(null);
  const startingReview = useRef(false);
  useEffect(() => {
    const now = page.data;
    if (now && (!seen || seen.pr.repo !== now.pr.repo || seen.pr.number !== now.pr.number)) setSeen(now);
  }, [page.data, seen]);
  const pad = compact ? 12 : 24;
  const fabInset = useFabInset();
  // Keyboard: A opens the review sheet (Approve picked when allowed), R the quick comment (or the
  // Conversation tab without a ticket), M the merge box.
  const scope = useShortcutScope("pr");
  useShortcut("pr.approve", () => (page.data ? dispatch({ type: "sheet", open: true }) : false), { scope });
  useShortcut("pr.comment", () => (!page.data ? false : issueId ? setQuick(true) : setTab("conversation")), { scope });
  useShortcut("pr.merge", () => (page.data?.pr.state === "OPEN" ? setManage({ open: true, view: "merge" }) : false), { scope });
  // The chat offers this pull request as context (issue #156).
  useChatPage(page.data ? { kind: "pr", id: `${repo}#${number}`, label: `${repo.split("/").pop()}#${number}`, title: page.data.pr.title, url: page.data.pr.url, source: sourceKey(source) } : null);

  if (!page.data) {
    return (
      <View style={{ flex: 1, backgroundColor: colors.page }}>
        {compact ? null : <ScreenBar theme={theme} border={false}>{back ? <HeaderButton theme={theme} compact={false} icon="ArrowLeft" label={back.label} onPress={back.go} /> : <View style={{ flex: 1 }} />}</ScreenBar>}
        <View style={{ flex: 1, padding: pad, gap: space[3] }}>
          {page.error ? <Text style={{ ...font.body, color: colors.danger }}>{page.error.message}</Text> : <Loading />}
        </View>
      </View>
    );
  }

  const data = page.data;
  const verdicts = availability(data);
  const pending = pendingCount(data.pendingReview?.comments ?? 0, review.drafts);
  const saving = savingReview(review.drafts);
  const selectedFile = review.composer?.kind === "line" ? (data.files.find((f) => f.path === (review.composer as { selection: { path: string } }).selection.path) ?? null) : null;

  async function send(pendingReview: boolean) {
    const target = review.composer;
    if (!target || !review.body.trim()) return;
    // One queued comment at a time: a second "Start a review" before the first is saved would start
    // a second review (two taps in one frame both see the same state, hence the ref).
    if (pendingReview && (saving || startingReview.current)) return;
    if (pendingReview) startingReview.current = true;
    const op: PrOp =
      target.kind === "line"
        ? {
            kind: "line_comment",
            path: target.selection.path,
            side: target.selection.side,
            line: target.selection.end,
            startLine: target.selection.start === target.selection.end ? null : target.selection.start,
            body: review.body,
            pending: pendingReview,
            headSha: data.pr.headSha,
          }
        : { kind: "reply", threadId: target.threadId, body: review.body };
    const id = review.nextId;
    dispatch({ type: "send", pending: pendingReview });
    try {
      await runOp({ repo, number, op });
      await queryClient.invalidateQueries({ queryKey: key });
      dispatch({ type: "sent", id });
    } catch (error) {
      dispatch({ type: "failed", id, error: (error as Error).message });
      // The branch moved: reload, so the notice shows the new commits and a resend targets them.
      if (isStaleHead(error)) void queryClient.invalidateQueries({ queryKey: key });
    } finally {
      if (pendingReview) startingReview.current = false;
    }
  }

  const openThreads = data.threads.filter((t) => !t.isResolved).length;
  // A new head whose diff is the same (a rebase or merge of the base, often the user's own update)
  // needs no second look, so only a changed diff shows the notice.
  const change = seen ? headChange(seen, data) : null;
  const unseen = change && change.files.length > 0 ? change : null;
  const title = <PrTitle theme={theme} page={data} compact={compact} back={back ? <HeaderButton theme={theme} compact={false} icon="ArrowLeft" label={back.label} onPress={back.go} /> : null} ticketKey={ticket.data?.identifier ?? null} hostTag={hostTagShown && hosts ? <HostTag theme={theme} label={hosts.label(source.hostId)} hostId={source.hostId} /> : null} nav={navShown ? <NavButtons theme={theme} navigation={navShown} /> : null} />;
  // A phone pins only the tabs (and the Files toolbar): the title scrolls away with the content.
  // Quick comment and Jump to next move into "…".
  const menuItems: ManageMenuItem[] | undefined = compact
    ? [
        ...(issueId && !quick ? [{ label: "Quick comment", accessibilityLabel: "Quick comment to the PR and the agent", icon: "MessageSquarePlus", onPress: () => setQuick(true) }] : []),
        ...(issueId ? [{ label: "Jump to next", icon: "SkipForward", checked: rapid.on, onPress: () => rapid.setOn(!rapid.on) }] : []),
      ]
    : undefined;
  return (
    <KeyboardAwareView style={{ flex: 1, backgroundColor: colors.page }}>
      <View style={{ gap: space[2], paddingHorizontal: pad, paddingTop: compact ? 0 : space[2], borderBottomWidth: 1, borderBottomColor: colors.divider }}>
        {compact ? null : title}
        {!compact && <PrDetails theme={theme} page={data} />}
        <View style={{ flexDirection: "row", alignItems: "center", gap: space[1.5] }}>
          <View accessibilityRole="tablist" style={{ flexDirection: "row", flex: 1 }}>
            <TabButton theme={theme} tab={tab} onTab={setTab} value="conversation" label={compact ? "Conversation" : `Conversation ${data.comments.length + data.reviews.filter((r) => r.body || r.state !== "COMMENTED").length}`} />
            <TabButton theme={theme} tab={tab} onTab={setTab} value="files" label={`Files ${data.files.length}${openThreads && !compact ? ` · ${openThreads} open` : ""}`} />
            <TabButton theme={theme} tab={tab} onTab={setTab} value="checks" label={compact ? "Checks" : `Checks ${data.checks.length}`} />
          </View>
          <Button
            theme={theme}
            small={compact}
            tone={pending > 0 ? "primary" : "plain"}
            label={saving ? "Saving…" : pending > 0 ? `${compact ? "Finish" : "Finish review"} (${pending})` : "Review"}
            accessibilityLabel={pending > 0 ? "Finish your review" : "Review changes"}
            disabled={saving || (!verdicts.review_comment.ok && !data.pendingReview)}
            icon={<Icon name="ClipboardCheck" size={iconSize.sm} color={pending > 0 ? colors.primaryText : colors.text} />}
            shortcut="pr.approve"
            onPress={() => dispatch({ type: "sheet", open: true })}
          />
          {!compact && data.pr.state === "OPEN" ? (
            <Button theme={theme} label="Merge" accessibilityLabel="Merge options" icon={<Icon name="GitMerge" size={iconSize.sm} color={colors.text} />} shortcut="pr.merge" onPress={() => setManage({ open: true, view: "merge" })} />
          ) : null}
          <Button theme={theme} small={compact} label="" accessibilityLabel="More pull request actions" icon={<Icon name="Ellipsis" size={iconSize.md} color={colors.text} />} onPress={() => setManage({ open: true, view: "menu" })} />
        </View>
      </View>
      {unseen ? <HeadChangedNotice theme={theme} change={unseen} pad={pad} compact={compact} onFiles={() => setTab("files")} onDismiss={() => setSeen(data)} /> : null}
      {issueId && !compact ? (
        <RapidBar theme={theme} rapid={rapid} compact={compact}>
          {!quick && <Button theme={theme} small label="Quick comment" accessibilityLabel="Quick comment to the PR and the agent" icon={<Icon name="MessageSquarePlus" size={iconSize.sm} color={colors.text} />} shortcut="pr.comment" onPress={() => setQuick(true)} />}
        </RapidBar>
      ) : null}
      {quick && issueId ? (
        <QuickSend
          theme={theme}
          page={data}
          issueId={issueId}
          compact={compact}
          onClose={() => setQuick(false)}
          onSent={() => {
            setQuick(false);
            // Like a ticket comment: marks the ticket handled without a toast; with Jump to next on, the banner.
            rapid.handedBack(issueId ? "Commented on the PR and told the agent." : "Commented on the PR.", undefined, { quiet: true });
          }}
        />
      ) : null}
      <RapidBanner theme={theme} rapid={rapid} compact={compact} />
      <PrOutbox theme={theme} page={data} compact={compact} />
      {tab === "files" ? (
        <SafeSection theme={theme} what="files" resetKey={String(data.pr.updatedAt)}>
        <View style={{ flex: 1 }}>
          <PrFiles
            theme={theme}
            compact={compact}
            page={data}
            selection={review.selection}
            dispatch={dispatch}
            busyThreads={threadOp.isPending}
            onResolve={(thread, resolved) => threadOp.mutate({ kind: "resolve", threadId: thread.id, resolved })}
            onDeletePending={(commentId) => threadOp.mutate({ kind: "delete_pending_comment", commentId })}
            header={compact ? <View style={{ paddingHorizontal: pad, paddingVertical: space[2], borderBottomWidth: 1, borderBottomColor: colors.divider }}>{title}</View> : undefined}
          />
          <ChatFabClearance>
          <DraftNotes theme={theme} drafts={review.drafts} dispatch={dispatch} />
          {review.composer ? (
            <LineComposer
              theme={theme}
              state={review}
              dispatch={dispatch}
              file={selectedFile}
              hasPending={pending > 0}
              canComment={review.composer.kind === "line" && !verdicts.line_comment.ok ? verdicts.line_comment.reason : null}
              saving={saving}
              onSend={(p) => void send(p)}
            />
          ) : (
            <PendingBar theme={theme} count={pending} saving={saving} onFinish={() => dispatch({ type: "sheet", open: true })} />
          )}
          </ChatFabClearance>
        </View>
        </SafeSection>
      ) : (
        <KeptPlace value={place.registry}>
        <KeyboardAwareScrollView
          ref={place.ref}
          scrollEventThrottle={place.scrollEventThrottle}
          onScroll={place.onScroll}
          onScrollBeginDrag={place.onScrollBeginDrag}
          onContentSizeChange={place.onContentSizeChange}
          {...place.input}
          refreshControl={<RefreshControl refreshing={pull.refreshing} onRefresh={pull.onRefresh} tintColor={colors.textMuted} />}
          style={{ flex: 1 }}
          contentContainerStyle={{ padding: pad, paddingBottom: Math.max(pad, fabInset), gap: space[3] }}
        >
          {compact ? <PlacePart id="title">{title}</PlacePart> : null}
          {tab === "conversation" ? (
            <>
              {compact && <PlacePart id="details"><PrDetails theme={theme} page={data} /></PlacePart>}
              <SafeSection theme={theme} what="overview" resetKey={String(data.pr.updatedAt)}>
                <PrOverview theme={theme} page={data} onTab={setTab} />
              </SafeSection>
              <SafeSection theme={theme} what="conversation" resetKey={String(data.pr.updatedAt)}>
              <PrConversation
                theme={theme}
                page={data}
                issueId={issueId}
                onQuickSent={() => rapid.handedBack("Commented on the PR and told the agent.", undefined, { quiet: true })}
                mergeBox={<MergeBox theme={theme} page={data} issueId={issueId} onMerged={() => rapid.handedBack("Merged.")} />}
              />
              </SafeSection>
            </>
          ) : data.checks.length ? (
            <>
              <RerunFailed theme={theme} page={data} />
              {data.checks.map((check, index) => (
                <PlacePart key={`${check.name}-${index}`} id={`check:${check.name}:${index}`}>
                  <CheckRow theme={theme} repo={data.pr.repo} check={check} />
                </PlacePart>
              ))}
            </>
          ) : (
            <Text style={{ ...font.body, color: colors.textMuted }}>No checks on the latest commit.</Text>
          )}
        </KeyboardAwareScrollView>
        </KeptPlace>
      )}
      <SubmitReviewSheet theme={theme} page={data} pendingCount={pending} open={review.sheet} onOpenChange={(open) => dispatch({ type: "sheet", open })} onSubmitted={(event) => rapid.handedBack(event === "APPROVE" ? "Approved." : event === "REQUEST_CHANGES" ? "Requested changes." : "Review submitted.")} />
      <ManageSheet theme={theme} page={data} issueId={issueId} onMerged={() => rapid.handedBack("Merged.")} view={manage.view} onView={(view) => setManage({ open: true, view })} open={manage.open} onOpenChange={(open) => setManage((m) => ({ ...m, open }))} items={menuItems} />
    </KeyboardAwareView>
  );
}

// The branch got new commits while the PR was open. Merge, approve and line comments refuse the old
// head (see STALE_HEAD), so this says what changed before the user tries again.
function HeadChangedNotice({ theme, change, pad, compact, onFiles, onDismiss }: { theme: PluginTheme; change: HeadChange; pad: number; compact: boolean; onFiles(): void; onDismiss(): void }) {
  const colors = paletteOf(theme);
  const shown = change.files.slice(0, 4);
  const more = change.files.length - shown.length;
  return (
    <View
      accessibilityLabel="New commits on this pull request"
      style={{ flexDirection: compact ? "column" : "row", alignItems: compact ? "stretch" : "center", gap: compact ? space[1.5] : space[3], paddingHorizontal: pad, paddingVertical: space[2], backgroundColor: colors.surface, borderBottomWidth: 1, borderBottomColor: colors.warning }}
    >
      <View style={{ flex: compact ? undefined : 1, gap: space[0.5] }}>
        <View style={{ flexDirection: "row", alignItems: "center", gap: space[1.5] }}>
          <Icon name="GitCommitHorizontal" size={iconSize.sm} color={colors.warning} />
          <Text style={{ flex: 1, color: colors.text, ...font.label, fontWeight: weight.semibold }}>
            New commits since you loaded it: <Text style={{ fontFamily: MONO, fontWeight: weight.regular }}>{shortSha(change.from)} → {shortSha(change.to)}</Text>
          </Text>
        </View>
        <Text style={{ color: colors.textMuted, ...font.caption }}>
          Changed: {shown.join(", ")}
          {more > 0 ? ` and ${more} more` : ""}. Review them before you approve or merge.
        </Text>
      </View>
      <View style={{ flexDirection: "row", justifyContent: "flex-end", gap: space[2] }}>
        <Button theme={theme} small label="Show files" accessibilityLabel="Show the changed files" onPress={onFiles} />
        <Button theme={theme} small tone="primary" label="Got it" accessibilityLabel="Dismiss the new commits notice" onPress={onDismiss} />
      </View>
    </View>
  );
}

// A part of the page that can be the place kept across a flip (kept-scroll.tsx).
function PlacePart({ id, children }: { id: string; children: ReactNode }) {
  const placeRef = usePlaceRef();
  return (
    <View ref={placeRef(id) as never} collapsable={false}>
      {children}
    </View>
  );
}
