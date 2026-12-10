// The Pull requests list (open PRs linked to Multica tickets, grouped), its header count, and the
// small PR chips on board cards and inbox rows. All read one cached `multica.pr.list` result.
import { usePullRefresh } from "./pull-refresh";
import type { PluginTheme } from "@getpaseo/plugin";
import { callOn, keyFor, useKey, useRpc, useSource, type Source } from "./source";
import { Icon } from "@getpaseo/plugin/client/ui";
import { useQueries, useQuery, useQueryClient } from "@tanstack/react-query";
import { useCallback, useMemo } from "react";
import { Pressable, RefreshControl, ScrollView, Text, View } from "react-native";
import { useShownHosts } from "./hosts";
import { ListSkeleton } from "./skeleton";
import { HostDownBanner, ListEmpty, ListError } from "./list-state";
import { prListRpc, type PrListRow } from "../shared/contracts";
import { groupPrs, needsReviewCount, reviewState, type ReviewTone } from "../shared/pr-rules";
import { ChecksBadge } from "./ticket-prs";
import { timeAgo } from "./format";
import { font, iconSize, radii, space, weight } from "./tokens";
import { paletteOf } from "./palette";
import { useFabInset } from "./chat-panel";

// One list per source: ["multica", <source>, "pr-list"].
export function usePrList(enabled = true) {
  const qk = useKey();
  const list = useRpc(prListRpc);
  return useQuery({ queryKey: qk("pr-list"), queryFn: () => list({}), enabled, staleTime: 60_000, refetchInterval: 120_000 });
}

// PRs that need your review, summed over several sources (the navigation's count).
export function usePrNeedsReviewAcross(sources: readonly Source[]): number {
  const lists = useQueries({
    queries: sources.map((source) => ({
      queryKey: keyFor(source, "pr-list"),
      queryFn: () => callOn(source, prListRpc, {}),
      staleTime: 60_000,
      refetchInterval: 120_000,
    })),
  });
  return lists.reduce((sum, list) => sum + (list.data ? needsReviewCount(list.data.rows) : 0), 0);
}

// The open PRs of one ticket, from the shared list.
export function usePrsFor(issueId: string): PrListRow[] {
  const qk = useKey();
  const list = useRpc(prListRpc);
  return (
    useQuery({
      queryKey: qk("pr-list"),
      queryFn: () => list({}),
      staleTime: 60_000,
      select: (data) => data.rows.filter((row) => row.issueId === issueId),
    }).data ?? []
  );
}

function toneColor(theme: PluginTheme, tone: ReviewTone) {
  const colors = paletteOf(theme);
  return tone === "success" ? colors.success : tone === "danger" ? colors.danger : tone === "warning" ? colors.warningText : colors.textMuted;
}

const NO_PRS: PrListRow[] = [];

// Every ticket's open PRs from the shared list, by ticket, built once per list (a board passes each
// card its own, instead of one query observer per card). An unchanged list gives the same map, and
// a ticket without PRs always the same empty array, so memoised cards don't redraw.
export function usePrsByIssue(): (issueId: string) => PrListRow[] {
  const data = usePrList().data;
  const byIssue = useMemo(() => {
    const map = new Map<string, PrListRow[]>();
    for (const row of data?.rows ?? []) {
      const list = map.get(row.issueId);
      if (list) list.push(row);
      else map.set(row.issueId, [row]);
    }
    return map;
  }, [data]);
  return useCallback((issueId: string) => byIssue.get(issueId) ?? NO_PRS, [byIssue]);
}

// "#101" with a PR icon, coloured by failing checks first, then review state. Display only: it sits
// inside the card's own pressable. `rows` when the caller has them (usePrsByIssue), else the ticket's
// are looked up.
export function PrChips({ theme, issueId, rows: given, max = 2 }: { theme: PluginTheme; issueId: string; rows?: PrListRow[]; max?: number }) {
  return given ? <PrChipRow theme={theme} rows={given} max={max} /> : <LookedUpPrChips theme={theme} issueId={issueId} max={max} />;
}

function LookedUpPrChips({ theme, issueId, max }: { theme: PluginTheme; issueId: string; max: number }) {
  return <PrChipRow theme={theme} rows={usePrsFor(issueId)} max={max} />;
}

function PrChipRow({ theme, rows, max }: { theme: PluginTheme; rows: PrListRow[]; max: number }) {
  if (!rows.length) return null;
  return (
    <View style={{ flexDirection: "row", gap: space[1], flexWrap: "wrap" }}>
      {rows.slice(0, max).map((row) => {
        const state = reviewState(row);
        const color = row.checks.failed > 0 ? paletteOf(theme).danger : toneColor(theme, state.tone);
        const label = `Pull request ${row.repo} number ${row.number}: ${row.checks.failed > 0 ? `${row.checks.failed} failing checks, ` : ""}${state.label}`;
        return (
          <View
            key={`${row.repo}#${row.number}`}
            accessible
            accessibilityLabel={label}
            style={{ flexDirection: "row", alignItems: "center", gap: space[1], paddingHorizontal: space[1.5], paddingVertical: 1, borderRadius: radii.full, borderWidth: 1, borderColor: color }}
          >
            <Icon name={row.isDraft ? "GitPullRequestDraft" : "GitPullRequest"} size={iconSize.xs} color={color} />
            <Text style={{ color, ...font.micro }}>#{row.number}</Text>
          </View>
        );
      })}
      {rows.length > max ? <Text style={{ color: paletteOf(theme).textMuted, ...font.micro }}>+{rows.length - max}</Text> : null}
    </View>
  );
}

function PrRow({ theme, compact, row, onOpenPr, onOpenTicket }: { theme: PluginTheme; compact: boolean; row: PrListRow; onOpenPr(row: PrListRow): void; onOpenTicket(row: PrListRow): void }) {
  const colors = paletteOf(theme);
  const state = reviewState(row);
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`Open pull request ${row.repo} number ${row.number}: ${row.title}`}
      onPress={() => onOpenPr(row)}
      style={({ pressed }) => ({ flexDirection: "row", gap: space[2.5], paddingVertical: space[2], paddingHorizontal: compact ? space[3] : space[4], borderBottomWidth: 1, borderBottomColor: colors.divider, backgroundColor: pressed ? colors.pressed : colors.page })}
    >
      <Icon name={row.isDraft ? "GitPullRequestDraft" : "GitPullRequest"} size={iconSize.md} color={row.isDraft ? colors.textMuted : colors.success} />
      <View style={{ flex: 1, gap: space[1] }}>
        <View style={{ flexDirection: "row", alignItems: "center", gap: space[2] }}>
          <Pressable accessibilityRole="button" accessibilityLabel={`Open ticket ${row.identifier}`} onPress={() => onOpenTicket(row)} hitSlop={4}>
            <Text style={{ color: colors.link, ...font.caption, fontWeight: weight.semibold }}>{row.identifier}</Text>
          </Pressable>
          <Text numberOfLines={1} style={{ ...font.body, flex: 1, color: colors.text, fontWeight: weight.semibold }}>
            {row.title}
          </Text>
          {!compact && <Text style={{ color: colors.textMuted, ...font.caption }}>{timeAgo(row.updatedAt)}</Text>}
        </View>
        <View style={{ flexDirection: "row", alignItems: "center", gap: space[2.5], flexWrap: "wrap" }}>
          <Text numberOfLines={1} style={{ color: colors.textMuted, ...font.caption }}>
            {row.repo}#{row.number} · {row.author}
          </Text>
          <Text style={{ ...font.caption }}>
            <Text style={{ color: colors.success }}>+{row.additions}</Text> <Text style={{ color: colors.danger }}>−{row.deletions}</Text>
            <Text style={{ color: colors.textMuted }}> · {row.changedFiles} {row.changedFiles === 1 ? "file" : "files"}</Text>
          </Text>
          <ChecksBadge theme={theme} checks={row.checks} />
          <Text style={{ color: toneColor(theme, state.tone), ...font.caption, fontWeight: weight.semibold }}>{state.label}</Text>
          {row.mergeStateStatus === "DIRTY" ? <Text style={{ color: colors.danger, ...font.caption }}>Conflicts</Text> : row.mergeStateStatus === "BEHIND" ? <Text style={{ color: colors.textMuted, ...font.caption }}>Behind</Text> : null}
        </View>
      </View>
    </Pressable>
  );
}

export function PrListView({ theme, compact, onOpenPr, onOpenTicket }: { theme: PluginTheme; compact: boolean; onOpenPr(row: PrListRow): void; onOpenTicket(row: PrListRow): void }) {
  const colors = paletteOf(theme);
  const qk = useKey();
  const source = useSource();
  const list = useRpc(prListRpc);
  const queryClient = useQueryClient();
  const query = usePrList();
  const hosts = useShownHosts();
  const refresh = async () => {
    const fresh = await list({ refresh: true });
    queryClient.setQueryData(qk("pr-list"), fresh);
  };
  const pull = usePullRefresh(refresh);
  const fabInset = useFabInset();
  const hostId = source.hostId;
  if (!query.data) {
    return <View style={{ flex: 1, paddingVertical: space[2] }}><HostDownBanner theme={theme} hostIds={[hostId]} onRetry={() => void query.refetch()} />{hosts.isStale(hostId) ? null : query.error ? <ListError theme={theme} host={hosts.label(hosts.screenHost)} message={query.error.message} onRetry={() => void query.refetch()} /> : <ListSkeleton theme={theme} />}</View>;
  }
  const groups = groupPrs(query.data.rows);
  return (
    <ScrollView style={{ flex: 1 }} contentContainerStyle={{ paddingBottom: Math.max(space[6], fabInset) }} refreshControl={<RefreshControl refreshing={pull.refreshing} onRefresh={pull.onRefresh} tintColor={colors.textMuted} />}>
      <View style={{ flexDirection: "row", alignItems: "center", gap: space[2], paddingHorizontal: compact ? space[3] : space[4], paddingVertical: space[1.5] }}>
        <Text style={{ flex: 1, color: colors.textMuted, ...font.caption }}>
          {query.data.rows.length} open, linked to tickets · updated {timeAgo(query.data.fetchedAt, { ago: true })}
        </Text>
        <Pressable accessibilityRole="button" accessibilityLabel="Refresh pull requests" onPress={() => void refresh()} hitSlop={6} style={{ padding: space[1] }}>
          <Icon name="RefreshCw" size={iconSize.sm} color={colors.textMuted} />
        </Pressable>
      </View>
      <HostDownBanner theme={theme} hostIds={[hostId]} onRetry={() => void query.refetch()} />
      {query.data.errors.map((error, i) => (
        <ListError key={i} theme={theme} message={error} onRetry={() => void refresh()} />
      ))}
      {groups.length === 0 ? (
        <ListEmpty theme={theme} title="No open pull requests" hint="Pull requests linked to tickets show here." />
      ) : (
        groups.map((group) => (
          <View key={group.group} accessibilityLabel={`${group.title}, ${group.rows.length}`}>
            <View style={{ flexDirection: "row", alignItems: "center", gap: space[2], paddingHorizontal: compact ? space[3] : space[4], paddingTop: space[3], paddingBottom: space[1.5], borderBottomWidth: 1, borderBottomColor: colors.divider }}>
              <Text style={{ ...font.body, color: colors.text, fontWeight: weight.semibold }}>{group.title}</Text>
              <Text style={{ ...font.body, color: colors.textMuted }}>{group.rows.length}</Text>
            </View>
            {group.rows.map((row) => (
              <PrRow key={`${row.issueId}-${row.repo}#${row.number}`} theme={theme} compact={compact} row={row} onOpenPr={onOpenPr} onOpenTicket={onOpenTicket} />
            ))}
          </View>
        ))
      )}
    </ScrollView>
  );
}
