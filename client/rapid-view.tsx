// Rapid review on screen (issue #21): the "Jump to next" switch, previous / next buttons, and the
// banner that names what was just done, with Undo where it can be undone and Stay to cancel the
// jump. The order itself is client/rapid.ts.
import type { PluginTheme } from "@getpaseo/plugin";
import { useSettings } from "@getpaseo/plugin/client";
import { Icon, SettingsCard, SettingsSection, SettingsSwitch, useToast } from "@getpaseo/plugin/client/ui";
import { useQuery } from "@tanstack/react-query";
import { useEffect, useRef, useState } from "react";
import { Pressable, Switch, Text, View } from "react-native";
import { issuesRpc, rapidSettings } from "../shared/contracts";
import { prGroup } from "../shared/pr-rules";
import { useAssigneeFilter, useMe } from "./assignee-chips";
import { useInboxRows } from "./inbox-data";
import { usePrList } from "./pr-list";
import { buildNavigationQueue } from "./queue";
import { bannerText, nextTicket, previousTicket, rapidOrder, reviewTickets, visit, type RapidItem } from "./rapid";
import { sourceKey, useKey, useRpc, useSource } from "./source";
import { useViewPrefs } from "./view-prefs";

const JUMP_DELAY_MS = 3_000;

// Kept while the app runs: tickets handled and visited this session, as "<source key>:<issue id>".
let handled = new Set<string>();
let history: string[] = [];

export function useJumpToNext(): { on: boolean; ready: boolean; set(on: boolean): void } {
  const settings = useSettings(rapidSettings);
  const ready = settings.status === "ready";
  return {
    on: ready ? settings.values.jumpToNext : false,
    ready,
    set: (on) => {
      if (settings.status === "ready") void settings.save({ ...settings.values, jumpToNext: on }, settings.revision);
    },
  };
}

// This source's tickets in rapid order.
function useRapidOrder(currentId: string | null): RapidItem[] {
  const source = useSource();
  const qk = useKey();
  const getIssues = useRpc(issuesRpc);
  const { boardView, categories } = useViewPrefs().prefs;
  const me = useMe();
  const issues = useQuery({ queryKey: qk("issues", "all"), queryFn: () => getIssues({ projectIds: null }), staleTime: 30_000 });
  const assigned = useAssigneeFilter(issues.data, me, currentId ?? undefined);
  const inbox = useInboxRows("inbox", [source]).rows;
  const prs = usePrList().data?.rows ?? [];
  const running = (issue: { activity?: { state: string } }) => issue.activity?.state === "running";
  const board = assigned && me ? buildNavigationQueue(assigned, boardView, me, categories, currentId ?? "") : [];
  return rapidOrder({
    inbox: inbox.map((row) => ({ issueId: row.issueId, identifier: row.identifier, running: row.activity?.state === "running", unread: row.unread, at: row.at })),
    reviews: reviewTickets(
      prs.map((row) => ({ ...row, group: prGroup(row) })),
      issues.data ?? [],
    ),
    board: board.map((issue) => ({ issueId: issue.id, identifier: issue.identifier, running: running(issue) })),
  });
}

interface Banner {
  done: string;
  undo?: () => void;
  target: RapidItem | null;
}

export interface Rapid {
  on: boolean;
  setOn(on: boolean): void;
  next: RapidItem | null;
  previous: string | null;
  goNext(): void;
  goPrevious(): void;
  openBoard(): void;
  // Call after an action that hands the ticket back. Off: a toast. On: the banner, then the jump.
  handedBack(done: string, undo?: () => void): void;
  banner: Banner | null;
  stay(): void;
  undo(): void;
  goNow(): void;
}

export function useRapid({ currentId, jump, openBoard }: { currentId: string | null; jump(issueId: string): void; openBoard(): void }): Rapid {
  const source = useSource();
  const toast = useToast();
  const setting = useJumpToNext();
  const order = useRapidOrder(currentId);
  const [banner, setBanner] = useState<Banner | null>(null);
  const [, rerender] = useState(0);
  const latestJump = useRef(jump);
  latestJump.current = jump;
  const prefix = `${sourceKey(source)}:`;
  const handledHere = new Set([...handled].filter((key) => key.startsWith(prefix)).map((key) => key.slice(prefix.length)));

  useEffect(() => {
    if (currentId) history = visit(history, prefix + currentId);
  }, [currentId, prefix]);

  useEffect(() => {
    if (!banner?.target) return;
    const target = banner.target;
    const timer = setTimeout(() => {
      setBanner(null);
      latestJump.current(target.issueId);
    }, JUMP_DELAY_MS);
    return () => clearTimeout(timer);
  }, [banner]);

  const hereHistory = history.filter((key) => key.startsWith(prefix)).map((key) => key.slice(prefix.length));
  const next = nextTicket(order, currentId, handledHere);
  const previous = previousTicket(hereHistory, currentId);

  return {
    on: setting.on,
    setOn: setting.set,
    next,
    previous,
    goNext: () => next && jump(next.issueId),
    goPrevious: () => previous && jump(previous),
    openBoard,
    handedBack(done, undo) {
      if (currentId) handled = new Set(handled).add(prefix + currentId);
      if (!setting.on) {
        toast.show(done);
        return;
      }
      const skip = new Set(handledHere);
      if (currentId) skip.add(currentId);
      setBanner({ done, undo, target: nextTicket(order, currentId, skip) });
    },
    banner,
    stay: () => {
      if (currentId) {
        handled = new Set(handled);
        handled.delete(prefix + currentId);
      }
      setBanner(null);
      rerender((n) => n + 1);
    },
    undo: () => {
      banner?.undo?.();
      if (currentId) {
        handled = new Set(handled);
        handled.delete(prefix + currentId);
      }
      setBanner(null);
    },
    goNow: () => {
      const target = banner?.target;
      setBanner(null);
      if (target) jump(target.issueId);
    },
  };
}

function SmallButton({ theme, label, accessibilityLabel, icon, onPress, disabled, primary }: { theme: PluginTheme; label?: string; accessibilityLabel: string; icon?: string; onPress(): void; disabled?: boolean; primary?: boolean }) {
  const { colors } = theme;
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
        gap: 4,
        paddingHorizontal: label ? 8 : 6,
        paddingVertical: 4,
        borderRadius: 6,
        borderWidth: 1,
        borderColor: primary ? colors.accent : colors.border,
        backgroundColor: primary ? colors.accent : pressed ? colors.surface2 : colors.surface1,
        opacity: disabled ? 0.5 : 1,
      })}
    >
      {icon ? <Icon name={icon} size={14} color={primary ? colors.accentForeground : colors.foreground} /> : null}
      {label ? <Text style={{ color: primary ? colors.accentForeground : colors.foreground, fontSize: 12, fontWeight: primary ? "600" : "400" }}>{label}</Text> : null}
    </Pressable>
  );
}

// The switch and previous / next, as one slim row.
export function RapidBar({ theme, rapid, compact, children }: { theme: PluginTheme; rapid: Rapid; compact: boolean; children?: React.ReactNode }) {
  const { colors } = theme;
  return (
    <View style={{ flexDirection: "row", alignItems: "center", gap: 8, paddingHorizontal: compact ? 12 : 24, paddingVertical: 6, borderBottomWidth: 1, borderBottomColor: colors.border, flexWrap: "wrap" }}>
      <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
        <Switch
          accessibilityLabel="Jump to next"
          value={rapid.on}
          onValueChange={rapid.setOn}
          trackColor={{ true: colors.accent, false: colors.surface2 }}
          thumbColor={colors.surface0}
          style={{ transform: [{ scale: 0.8 }] }}
        />
        <Text style={{ color: colors.foregroundMuted, fontSize: 12 }}>Jump to next</Text>
      </View>
      {children}
      <View style={{ flex: 1 }} />
      <SmallButton theme={theme} icon="ChevronLeft" accessibilityLabel="Previous ticket needing you" onPress={rapid.goPrevious} disabled={!rapid.previous} />
      {rapid.next ? (
        <SmallButton theme={theme} label={`Next: ${rapid.next.identifier}`} icon="ChevronRight" accessibilityLabel={`Next ticket needing you, ${rapid.next.identifier}`} onPress={rapid.goNext} />
      ) : (
        <>
          <Text accessibilityLabel="All caught up" style={{ color: colors.foregroundMuted, fontSize: 12 }}>
            All caught up
          </Text>
          <SmallButton theme={theme} label="Board" accessibilityLabel="Back to the board" onPress={rapid.openBoard} />
        </>
      )}
    </View>
  );
}

// After an action with the switch on: what was done, where it goes, Undo / Stay / Go now; or
// "You're all caught up" with the board.
export function RapidBanner({ theme, rapid, compact }: { theme: PluginTheme; rapid: Rapid; compact: boolean }) {
  const { colors } = theme;
  const banner = rapid.banner;
  if (!banner) return null;
  const buttons = (
    <>
      {banner.undo ? <SmallButton theme={theme} label="Undo" accessibilityLabel="Undo" onPress={rapid.undo} /> : null}
      <SmallButton theme={theme} label="Stay" accessibilityLabel="Stay on this ticket" onPress={rapid.stay} />
      {banner.target ? (
        <SmallButton theme={theme} primary label="Go now" accessibilityLabel={`Open ${banner.target.identifier} now`} onPress={rapid.goNow} />
      ) : (
        <SmallButton theme={theme} primary label="Board" accessibilityLabel="Back to the board" onPress={rapid.openBoard} />
      )}
    </>
  );
  return (
    <View
      accessibilityLabel={bannerText(banner.done, banner.target)}
      accessibilityLiveRegion="polite"
      style={{ gap: 8, marginHorizontal: compact ? 12 : 24, marginVertical: 6, paddingHorizontal: 12, paddingVertical: 8, borderRadius: 8, borderWidth: 1, borderColor: colors.accent, backgroundColor: colors.surface1 }}
    >
      <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
        <Icon name={banner.target ? "ArrowRight" : "PartyPopper"} size={16} color={colors.accent} />
        <Text style={{ flex: 1, color: colors.foreground }}>
          {banner.done} <Text style={{ color: colors.foregroundMuted }}>{banner.target ? `Opening ${banner.target.identifier}…` : "You're all caught up."}</Text>
        </Text>
        {!compact && buttons}
      </View>
      {compact && <View style={{ flexDirection: "row", justifyContent: "flex-end", gap: 8 }}>{buttons}</View>}
    </View>
  );
}

// Settings → Plugins → Multica → Rapid review.
export function RapidSettings() {
  const settings = useSettings(rapidSettings);
  if (settings.status === "loading") return null;
  if (settings.status === "error") return <Text>{settings.error}</Text>;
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
