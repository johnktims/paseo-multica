// Rapid review on screen (issue #21): the "Jump to next" switch, previous / next buttons, and the
// banner that names what was just done, with Undo where it can be undone and Stay to cancel the
// jump. The order itself is client/rapid.ts.
import type { PluginTheme } from "@getpaseo/plugin";
import { useSettings } from "@getpaseo/plugin/client";
import { Icon, SettingsCard, SettingsSection, SettingsSwitch, useToast } from "@getpaseo/plugin/client/ui";
import { useQuery } from "@tanstack/react-query";
import { useEffect, useRef, useState } from "react";
import { Pressable, Switch, Text, View } from "react-native";
import { rapidSettings } from "../shared/contracts";
import { prGroup } from "../shared/pr-rules";
import { useAssigneeFilter, useMe } from "./assignee-chips";
import { useInboxActions, useInboxRows } from "./inbox-data";
import type { HostRow } from "./inbox-list";
import { usePrList } from "./pr-list";
import { buildNavigationQueue } from "./queue";
import { useOptionalShownHosts } from "./hosts";
import { HostPip } from "./host-tag";
import { OutboxAlert } from "./outbox-view";
import { bannerReducer, bannerText, handBackOutcome, nextTicket, pickNavigation, previousTicket, rapidKey, rapidOrder, reviewTickets, splitRapidKey, stableOrder, visit, type RapidItem } from "./rapid";
import { parseSourceKey, sourceKey, sourceOf, useKey, useSource, type Source } from "./source";
import { useIssuesLoader } from "./issues-query";
import { useViewPrefs } from "./view-prefs";
import { font, iconSize, radii, space, weight } from "./tokens";
import { paletteOf } from "./palette";

const JUMP_DELAY_MS = 3_000;

// Kept while the app runs: tickets handled and visited this session, as rapidKeys
// ("<source key>:<issue id>"), and the order Next walks for each set of hosts (see stableOrder).
let handled = new Set<string>();
let history: string[] = [];
const walked = new Map<string, RapidItem[]>();

// The setting as last rendered, for the Command Center's "Toggle Jump to next", which runs outside
// React. Any mounted reader keeps it fresh (the Multica sidebar row is one).
let latestJump: ReturnType<typeof useSettings<typeof rapidSettings.schema>> | null = null;

// Flips Jump to next; false when the setting hasn't loaded on this device yet.
export function toggleJumpToNext(): boolean {
  const settings = latestJump;
  if (settings?.status !== "ready") return false;
  void settings.save({ ...settings.values, jumpToNext: !settings.values.jumpToNext }, settings.revision);
  return true;
}

export function useJumpToNext(): { on: boolean; ready: boolean; set(on: boolean): void } {
  const settings = useSettings(rapidSettings);
  latestJump = settings;
  const ready = settings.status === "ready";
  return {
    on: ready ? settings.values.jumpToNext : false,
    ready,
    set: (on) => {
      if (settings.status === "ready") void settings.save({ ...settings.values, jumpToNext: on }, settings.revision);
    },
  };
}

// A ticket Next or previous goes to, on its own host and connection.
export interface RapidTarget {
  issueId: string;
  source: Source;
  // The ticket key, when known: a phone's header shows it as the screen title.
  identifier?: string;
}

function targetOf(key: string, fallback: Source): RapidTarget {
  const { source, issueId } = splitRapidKey(key);
  return { issueId, source: source === null ? fallback : parseSourceKey(source) };
}

// The tickets in rapid order, kept stable across refetches, and the unread inbox rows. The inbox
// part is merged across the hosts on show (and the ticket's own host), newest first; the PR reviews
// and the board come from the ticket's own host.
function useRapidOrder(currentId: string | null, inboxStaleTime?: number): { order: RapidItem[]; unread: HostRow[] } {
  const source = useSource();
  const hosts = useOptionalShownHosts();
  const here = sourceKey(source);
  const inboxSources = [...(hosts?.shown ?? [])];
  if (!inboxSources.some((shown) => sourceKey(shown) === here)) inboxSources.unshift(source);
  const qk = useKey();
  const getIssues = useIssuesLoader();
  const { boardView, categories } = useViewPrefs().prefs;
  const me = useMe();
  const issues = useQuery({ queryKey: qk("issues", "all"), queryFn: () => getIssues({ projectIds: null }), staleTime: 30_000 });
  const assigned = useAssigneeFilter(issues.data, me, currentId ?? undefined);
  const inboxRows = useInboxRows("inbox", inboxSources, undefined, inboxStaleTime);
  const inbox = inboxRows.rows.filter((row) => row.reason !== null);
  const prs = usePrList().data?.rows ?? [];
  const running = (issue: { activity?: { state: string } }) => issue.activity?.state === "running";
  const board = assigned && me ? buildNavigationQueue(assigned, boardView, me, categories, currentId ?? "") : [];
  const currentKey = currentId === null ? null : `${here}:${currentId}`;
  // The ticket on screen keeps its place among the inbox items even once opening it has marked it
  // read, so Next carries on down the inbox from there.
  const rowKeyOf = (row: HostRow) => `${sourceKey(sourceOf(row))}:${row.issueId}`;
  const fresh = rapidOrder({
    inbox: inbox.map((row) => ({ issueId: row.issueId, identifier: row.identifier, running: row.activity?.state === "running", unread: row.unread || rowKeyOf(row) === currentKey, at: row.at, source: sourceKey(sourceOf(row)) })),
    reviews: reviewTickets(
      prs.map((row) => ({ ...row, group: prGroup(row) })),
      issues.data ?? [],
    ).map((item) => ({ ...item, source: here })),
    board: board.map((issue) => ({ issueId: issue.id, identifier: issue.identifier, running: running(issue), source: here })),
  });
  // One walked order per set of hosts, kept when Next moves to another host's ticket.
  const key = inboxSources.map(sourceKey).sort().join(" ");
  // Until the sources have loaded, keep the walked order rather than shrink it to what has arrived.
  const loaded = Boolean(issues.data) && !inboxRows.loading;
  // Board and review tickets that turn up because the ticket's host changed queue behind the rest.
  const unreadKeys = new Set(inbox.filter((row) => row.unread).map(rowKeyOf));
  const order = loaded ? stableOrder(walked.get(key) ?? [], fresh, currentKey, (item) => !unreadKeys.has(rapidKey(item))) : (walked.get(key) ?? fresh);
  useEffect(() => {
    if (loaded) walked.set(key, order);
  });
  return { order, unread: inbox.filter((row) => row.unread) };
}

interface Banner {
  done: string;
  undo?: () => void;
  target: RapidItem | null;
  for: string | null;
}

export interface Rapid {
  on: boolean;
  setOn(on: boolean): void;
  next: RapidItem | null;
  previous: RapidTarget | null;
  // When the next ticket is on another host than this one: that host's name, for the button.
  nextHost: string | null;
  nextHostId: string | null;
  goNext(): void;
  goPrevious(): void;
  openBoard(): void;
  // Opens a ticket on its own host and connection (the outbox alert's "Open ticket").
  open(target: RapidTarget): void;
  // Call after an action that hands the ticket back. Off: a toast. On: the banner, then the jump.
  // `quiet`: no toast when there is no banner to show (see handBackOutcome).
  handedBack(done: string, undo?: () => void, options?: { quiet?: boolean }): void;
  banner: Banner | null;
  stay(): void;
  undo(): void;
  goNow(): void;
}

// `jump` opens a ticket on its own host and connection: the screen decides whether that is a move
// within itself (same source) or a new screen.
export function useRapid({ currentId, jump, openBoard, inboxStaleTime }: { currentId: string | null; jump(target: RapidTarget): void; openBoard(): void; inboxStaleTime?: number }): Rapid {
  const source = useSource();
  const hosts = useOptionalShownHosts();
  const toast = useToast();
  const setting = useJumpToNext();
  const { order, unread } = useRapidOrder(currentId, inboxStaleTime);
  const { act } = useInboxActions();
  const [banner, setBanner] = useState<Banner | null>(null);
  const [, rerender] = useState(0);
  const here = sourceKey(source);
  const currentKey = currentId === null ? null : `${here}:${currentId}`;
  // Arriving at an unread inbox item marks it read, the way opening it from the inbox does.
  const arrive = (item: RapidItem) => {
    const row = unread.find((candidate) => `${sourceKey(sourceOf(candidate))}:${candidate.issueId}` === rapidKey(item));
    if (row) act(row, "read");
    jump({ ...targetOf(rapidKey(item), source), identifier: item.identifier });
  };
  const latestJump = useRef(arrive);
  latestJump.current = arrive;
  // The ticket on screen now. An action's callback can arrive after the user moved on; it must not
  // start a jump from the ticket they left.
  const shown = useRef(currentId);
  shown.current = currentId;

  // Moving to another ticket (Next, previous, a sub-issue, the header's arrows) cancels a pending jump.
  useEffect(() => setBanner((current) => bannerReducer(current, { type: "shown", issueId: currentId }) as Banner | null), [currentId]);

  useEffect(() => {
    if (currentKey) history = visit(history, currentKey);
  }, [currentKey]);

  useEffect(() => {
    if (!banner?.target) return;
    const target = banner.target;
    const timer = setTimeout(() => {
      setBanner(null);
      latestJump.current(target);
    }, JUMP_DELAY_MS);
    return () => clearTimeout(timer);
  }, [banner]);

  const next = nextTicket(order, currentKey, handled);
  const previousKey = previousTicket(history, currentKey);
  const previous = previousKey ? targetOf(previousKey, source) : null;
  const nextSource = next?.source ?? here;
  const nextHostId = next && nextSource !== here ? parseSourceKey(nextSource).hostId : null;
  const nextHost = nextHostId ? (hosts?.label(nextHostId) ?? null) : null;

  return {
    on: setting.on,
    setOn: setting.set,
    next,
    previous,
    nextHost,
    nextHostId,
    goNext: () => {
      setBanner(null);
      if (next) arrive(next);
    },
    goPrevious: () => {
      setBanner(null);
      if (previous) jump(previous);
    },
    openBoard: () => {
      setBanner(null);
      openBoard();
    },
    open: (target) => {
      setBanner(null);
      jump(target);
    },
    handedBack(done, undo, options) {
      if (currentKey) handled = new Set(handled).add(currentKey);
      const next = bannerReducer<RapidItem>(null, { type: "handed", actedOn: currentId, shown: shown.current, done, target: setting.on ? nextTicket(order, currentKey, handled) : null });
      const outcome = handBackOutcome(setting.on, Boolean(next), Boolean(options?.quiet));
      if (outcome === "banner" && next) setBanner({ ...next, undo });
      else {
        if (outcome === "toast") toast.show(done);
        // "next" now skips this ticket.
        rerender((n) => n + 1);
      }
    },
    banner,
    stay: () => {
      if (currentKey) {
        handled = new Set(handled);
        handled.delete(currentKey);
      }
      setBanner(null);
      rerender((n) => n + 1);
    },
    undo: () => {
      banner?.undo?.();
      if (currentKey) {
        handled = new Set(handled);
        handled.delete(currentKey);
      }
      setBanner(null);
    },
    goNow: () => {
      const target = banner?.target;
      setBanner(null);
      if (target) arrive(target);
    },
  };
}

// The single previous / next pair of a ticket (see pickNavigation): `list` is the order the ticket
// was opened from, null when there is none.
export function ticketNavigation(rapid: Rapid, list: { previous: (() => void) | null; next: (() => void) | null } | null) {
  return pickNavigation({ on: rapid.on, next: rapid.next, goNext: rapid.goNext, hasPrevious: Boolean(rapid.previous), goPrevious: rapid.goPrevious }, list);
}

// On a phone (`compact`) at least 36pt tall, which with the 4pt slop makes a 44pt target.
function SmallButton({ theme, compact, label, accessibilityLabel, icon, onPress, disabled, primary, tint }: { theme: PluginTheme; compact: boolean; label?: string; accessibilityLabel: string; icon?: string; onPress(): void; disabled?: boolean; primary?: boolean; tint?: string | null }) {
  const colors = paletteOf(theme);
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel}
      accessibilityState={{ disabled: Boolean(disabled) }}
      disabled={disabled}
      onPress={onPress}
      hitSlop={4}
      style={({ pressed }) => ({
        flexDirection: "row",
        alignItems: "center",
        justifyContent: "center",
        gap: space[1],
        minHeight: compact ? 36 : undefined,
        minWidth: compact ? 36 : undefined,
        paddingHorizontal: label ? space[2] : space[1.5],
        paddingVertical: space[1],
        borderRadius: radii.md,
        borderWidth: 1,
        borderColor: primary ? colors.primary : (tint ?? colors.border),
        backgroundColor: primary ? colors.primary : pressed ? colors.pressed : colors.surface,
        opacity: disabled ? 0.5 : 1,
      })}
    >
      {tint ? <HostPip color={tint} /> : null}
      {icon ? <Icon name={icon} size={iconSize.sm} color={primary ? colors.primaryText : colors.text} /> : null}
      {label ? <Text style={{ color: primary ? colors.primaryText : colors.text, ...font.caption, fontWeight: primary ? weight.semibold : weight.regular }}>{label}</Text> : null}
    </Pressable>
  );
}

// The switch and previous / next, as one slim row. Extra buttons (`children`) sit after the switch
// on wide layouts; a phone gives them a row of their own, so the navigation never wraps.
// `navigation={false}`: the screen's header holds previous / next, so the bar has just the switch.
export function RapidBar({ theme, rapid, compact, children, navigation: withNavigation = true }: { theme: PluginTheme; rapid: Rapid; compact: boolean; children?: React.ReactNode; navigation?: boolean }) {
  const colors = paletteOf(theme);
  const hosts = useOptionalShownHosts();
  const navigation = (
    <>
      <SmallButton theme={theme} compact={compact} icon="ChevronLeft" accessibilityLabel="Previous ticket needing you" onPress={rapid.goPrevious} disabled={!rapid.previous} />
      {rapid.next ? (
        <SmallButton
          theme={theme}
          compact={compact}
          label={`Next: ${rapid.next.identifier}${rapid.nextHost && !compact ? ` · ${rapid.nextHost}` : ""}`}
          icon="ChevronRight"
          accessibilityLabel={`Next ticket needing you, ${rapid.next.identifier}${rapid.nextHost ? ` on ${rapid.nextHost}` : ""}`}
          tint={rapid.nextHostId && hosts ? hosts.tint(rapid.nextHostId, theme) : null}
          onPress={rapid.goNext}
        />
      ) : (
        <>
          <Text accessibilityLabel="All caught up" numberOfLines={1} style={{ color: colors.textMuted, ...font.caption }}>
            All caught up
          </Text>
          <SmallButton theme={theme} compact={compact} label="Board" accessibilityLabel="Back to the board" onPress={rapid.openBoard} />
        </>
      )}
    </>
  );
  const toggle = (
    <View style={{ flexDirection: "row", alignItems: "center", gap: space[1.5], flexShrink: 1 }}>
      <Switch
        accessibilityLabel="Jump to next"
        value={rapid.on}
        onValueChange={rapid.setOn}
        style={{ transform: [{ scale: 0.8 }] }}
      />
      <Text numberOfLines={1} style={{ color: colors.textMuted, ...font.caption, flexShrink: 1 }}>
        Jump to next
      </Text>
    </View>
  );
  return (
    <View style={{ gap: space[1.5], paddingHorizontal: compact ? space[3] : space[6], paddingVertical: space[1.5], borderBottomWidth: 1, borderBottomColor: colors.divider }}>
      <View style={{ flexDirection: "row", alignItems: "center", gap: space[2] }}>
        {toggle}
        {compact ? null : children}
        <View style={{ flex: 1 }} />
        {withNavigation ? navigation : null}
      </View>
      {compact && children ? <View style={{ flexDirection: "row", alignItems: "center", gap: space[2] }}>{children}</View> : null}
    </View>
  );
}

// After an action with the switch on: what was done, where it goes, Undo / Stay / Go now; or
// "You're all caught up" with the board.
// A comment the outbox couldn't send on a ticket not on screen (after Jump to next, say) shows above
// it, with a way back to that ticket.
export function RapidBanner({ theme, rapid, compact }: { theme: PluginTheme; rapid: Rapid; compact: boolean }) {
  const alert = (
    <OutboxAlert
      theme={theme}
      compact={compact}
      onOpen={(entry) => rapid.open({ issueId: entry.issueId, source: parseSourceKey(entry.source), ...(entry.identifier ? { identifier: entry.identifier } : {}) })}
    />
  );
  return (
    <>
      {alert}
      <HandedBackBanner theme={theme} rapid={rapid} compact={compact} />
    </>
  );
}

function HandedBackBanner({ theme, rapid, compact }: { theme: PluginTheme; rapid: Rapid; compact: boolean }) {
  const colors = paletteOf(theme);
  const banner = rapid.banner;
  if (!banner) return null;
  const buttons = (
    <>
      {banner.undo ? <SmallButton theme={theme} compact={compact} label="Undo" accessibilityLabel="Undo" onPress={rapid.undo} /> : null}
      <SmallButton theme={theme} compact={compact} label="Stay" accessibilityLabel="Stay on this ticket" onPress={rapid.stay} />
      {banner.target ? (
        <SmallButton theme={theme} compact={compact} primary label="Go now" accessibilityLabel={`Open ${banner.target.identifier} now`} onPress={rapid.goNow} />
      ) : (
        <SmallButton theme={theme} compact={compact} primary label="Board" accessibilityLabel="Back to the board" onPress={rapid.openBoard} />
      )}
    </>
  );
  return (
    <View
      accessibilityLabel={bannerText(banner.done, banner.target)}
      accessibilityLiveRegion="polite"
      style={{ gap: space[2], marginHorizontal: compact ? space[3] : space[6], marginVertical: space[1.5], paddingHorizontal: space[3], paddingVertical: space[2], borderRadius: radii.lg, borderWidth: 1, borderColor: colors.brand, backgroundColor: colors.surface }}
    >
      <View style={{ flexDirection: "row", alignItems: "center", gap: space[2] }}>
        <Icon name={banner.target ? "ArrowRight" : "PartyPopper"} size={iconSize.md} color={colors.brand} />
        <Text style={{ ...font.body, flex: 1, color: colors.text }}>
          {banner.done} <Text style={{ color: colors.textMuted }}>{banner.target ? `Opening ${banner.target.identifier}…` : "You're all caught up."}</Text>
        </Text>
        {!compact && buttons}
      </View>
      {compact && <View style={{ flexDirection: "row", justifyContent: "flex-end", gap: space[2] }}>{buttons}</View>}
    </View>
  );
}

// Settings → Plugins → Multica → Rapid review.
export function RapidSettings() {
  const settings = useSettings(rapidSettings);
  if (settings.status === "loading") return null;
  if (settings.status === "error") return <Text style={{ ...font.body }}>{settings.error}</Text>;
  const ready = settings.status === "ready" ? settings : null;
  return (
    <SettingsSection title="Rapid review">
      <SettingsCard>
        <SettingsSwitch
          testID="multica-jump-to-next"
          label="Jump to next"
          hint="After sending a comment to the agent, submitting a review, merging, or archiving or snoozing from the inbox, open the next ticket that needs you: unread inbox items, then In Review tickets whose PR waits for your review, then the board. Off: stay on the ticket. Applies to this device."
          value={ready?.values.jumpToNext ?? false}
          disabled={!ready || settings.saving}
          error={settings.saveError ?? (settings.status === "invalid" ? settings.error : undefined)}
          onValueChange={(value) => ready && void ready.save({ ...ready.values, jumpToNext: value }, ready.revision)}
        />
      </SettingsCard>
    </SettingsSection>
  );
}
