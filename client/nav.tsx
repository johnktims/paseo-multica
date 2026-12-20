// The Multica navigation is shown as a rail on wide layouts, a screen opened from Inbox on phones,
// and an optional Paseo sidebar view.
import { StaleRow } from "./list-state";
import type { PluginTheme } from "@getpaseo/plugin";
import {
  Icon,
  ScrollView as HostScrollView,
  useToast,
} from "@getpaseo/plugin/client/ui";
import { useQueries, useQueryClient } from "@tanstack/react-query";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { Platform, Pressable, ScrollView, Text, View, type ViewStyle } from "react-native";
import {
  DEFAULT_CONNECTION_ID,
  inboxCountRpc,
  inboxListRpc,
  pinsRpc,
  treeRpc,
  type BoardViewName,
  type Pins,
  type ProjectSummary,
  type Tree,
  type ViewSettings,
} from "../shared/contracts";
import { HostPip, HostTag } from "./host-tag";
import type { HostButton } from "./host-selection";
import { railOrder, useRailGroups, type RailGroup } from "./host-waves";
import { useShownHosts, type ShownHosts } from "./hosts";
import { blurAfterPointerPress } from "./pointer-focus";
import { useUnreadCounts, type TicketRef } from "./inbox-data";
import { selectionKey } from "./picker";
import { callOn, keyFor, type Source, sourceKey } from "./source";
import { loadIssues } from "./issues-query";
import { StarIcon } from "./star";
import { applyChange } from "./view-prefs-model";
import { updateViewSettings, useViewSettings } from "./view-prefs";
import { allIssuesKey, useWorking } from "./working";
import { usePrNeedsReviewAcross } from "./pr-list";
import { Shake } from "./motion-views";
import { KeyHint } from "./shortcut-runtime";
import { PaseoSection } from "./paseo-section";
import { useChatLists } from "./chat-data";
import { chatButtonState } from "./chat-dock-model";
import { ChatButton } from "./chat-panel";

import type { Section } from "./nav-sections";
import { font, heights, iconSize, radii, space, weight } from "./tokens";
import { paletteOf } from "./palette";
export { SECTIONS, parseSection, type Section } from "./nav-sections";

// Where a navigation entry leads. Board entries can also pick the board's host, its project or
// folder, and its view.
export type NavTarget =
  | { section: "search" | "inbox" | "chat" | "working" | "prs" | "agents" }
  | {
      section: "board";
      view?: BoardViewName;
      hostId?: string;
      selection?: string;
    }
  | { section: "ticket"; ticket: TicketRef };

// Saves what a target changes in the device's view settings; returns the section to show.
export function applyNavTarget(
  target: NavTarget,
  hosts: ShownHosts,
): Section | "ticket" {
  if (target.section !== "board") return target.section;
  const hostId = target.hostId ?? hosts.board.hostId;
  // View values live under the source: the host with the connection it shows.
  const source = sourceKey(hosts.sourceFor(hostId));
  updateViewSettings((current) => {
    let next: ViewSettings = current.boardHost === hostId ? current : { ...current, boardHost: hostId };
    if (target.view && current.boardView !== target.view)
      next = applyChange(next, source, { boardView: target.view });
    if (target.selection)
      next = applyChange(next, source, {
        selection: target.selection,
      });
    return next;
  });
  return "board";
}

const PREFETCH_STALE_MS = 60_000;

// Tapping a host should feel instant: every usable host's inbox, counts and board list are fetched
// ahead, into the same cache the screens read.
function usePrefetch(hosts: ShownHosts) {
  const queryClient = useQueryClient();
  const usable = hosts.buttons
    .filter((button) => button.usable)
    .map((button) => button.id);
  useEffect(() => {
    for (const hostId of usable) {
      const source = hosts.sourceFor(hostId);
      void queryClient.prefetchQuery({
        queryKey: keyFor(source, "inbox-list", "inbox"),
        queryFn: () => callOn(source, inboxListRpc, { filter: "inbox" }),
        staleTime: PREFETCH_STALE_MS,
      });
      void queryClient.prefetchQuery({
        queryKey: keyFor(source, "inbox-count"),
        queryFn: () => callOn(source, inboxCountRpc, {}),
        staleTime: PREFETCH_STALE_MS,
      });
      void queryClient.prefetchQuery({
        queryKey: allIssuesKey(source),
        queryFn: () => loadIssues(source, null),
        staleTime: PREFETCH_STALE_MS,
      });
    }
  }, [usable.join("\n")]);
}

const DOT_COLOR = (theme: PluginTheme, dot: string) =>
  dot === "ok"
    ? paletteOf(theme).success
    : dot === "connecting"
      ? paletteOf(theme).warning
      : dot === "unavailable"
        ? paletteOf(theme).danger
        : paletteOf(theme).textMuted;

// One toggle per host: tap turns it on or off in the merged lists. The last one on can't be turned off: it shakes once instead
// (no message; its hint and, on the web, its hover title say "At least one host stays on"). A host that can't be used keeps its
// state, is dimmed, and says why when pressed.
const LAST_ON_HINT = "At least one host stays on";

// The web's native hover title, set on the chip's element (react-native-web doesn't pass a title prop on).
function useWebTitle(title: string | undefined) {
  const ref = useRef<View>(null);
  useEffect(() => {
    if (Platform.OS !== "web") return;
    const node = ref.current as unknown as {
      setAttribute?(name: string, value: string): void;
      removeAttribute?(name: string): void;
    } | null;
    if (title) node?.setAttribute?.("title", title);
    else node?.removeAttribute?.("title");
  }, [title]);
  return ref;
}

function HostChip({
  children,
  title,
  ...props
}: React.ComponentProps<typeof Pressable> & { title?: string }) {
  const ref = useWebTitle(title);
  return (
    <Pressable ref={ref} {...props}>
      {children}
    </Pressable>
  );
}
const CONNECTION_CHIP_HEIGHT_COMPACT = 30;

// A chip with a 44 pt tap area on a phone: the pressable is padded out to the tap height and the
// chip is drawn inside it (hitSlop does nothing on the web). Wide layouts keep the small chip.
function ChipButton({
  compact,
  chipHeight,
  chipStyle,
  children,
  ...props
}: Omit<React.ComponentProps<typeof Pressable>, "children" | "style"> & {
  children: ReactNode;
  title?: string;
  compact: boolean;
  chipHeight: number;
  chipStyle: ViewStyle;
}) {
  if (!compact)
    return (
      <HostChip {...props} style={chipStyle}>
        {children}
      </HostChip>
    );
  const extra = Math.max(0, Math.ceil((heights.tap - chipHeight) / 2));
  return (
    <HostChip {...props} style={{ paddingVertical: extra, justifyContent: "center" }}>
      <View style={chipStyle}>{children}</View>
    </HostChip>
  );
}

export function HostButtons({
  theme,
  compact,
}: {
  theme: PluginTheme;
  compact: boolean;
}) {
  const colors = paletteOf(theme);
  const hosts = useShownHosts();
  const toast = useToast();
  const [shook, setShook] = useState({ id: "", count: 0 });
  usePrefetch(hosts);
  if (!hosts.showButtons) return null;
  const turnedOn = hosts.buttons.filter(
    (button) => button.usable && hosts.isOn(button.id),
  );
  const chip = (button: HostButton) => {
    const on = hosts.isOn(button.id);
    const last = on && button.usable && turnedOn.length === 1;
    const dot = button.dot === "ok" && hosts.isStale(button.id) ? "offline" : button.dot;
    const offline = dot === "offline";
    const offlineHint = `${button.label} is offline.`;
    const tint = hosts.tint(button.id, theme);
    const state = on ? "on" : "off";
    return (
      <Shake key={button.id} token={shook.id === button.id ? shook.count : 0}>
        <ChipButton
          compact={compact}
          chipHeight={heights.row}
          title={offline ? offlineHint : last ? LAST_ON_HINT : undefined}
          accessibilityRole="button"
          accessibilityLabel={`Host ${button.label}`}
          accessibilityHint={
            offline
              ? offlineHint
              : last
                ? LAST_ON_HINT
                : button.usable
                  ? `Turned ${state}. Tap to turn it ${on ? "off" : "on"}`
                  : (button.reason ?? undefined)
          }
          accessibilityState={{ selected: on, disabled: !button.usable }}
          onPress={() => {
            if (!button.usable)
              toast.error(button.reason ?? `${button.label} is unavailable.`);
            else if (!hosts.toggle(button.id))
              setShook((current) => ({
                id: button.id,
                count: current.count + 1,
              }));
          }}
          chipStyle={{
            flexDirection: "row",
            alignItems: "center",
            gap: space[1.5],
            height: compact ? heights.row : heights.button,
            paddingHorizontal: space[2.5],
            borderRadius: radii.full,
            borderWidth: 1,
            borderStyle: on ? "solid" : "dashed",
            borderColor: on ? tint : colors.border,
            backgroundColor: on ? colors.selected : "transparent",
            opacity: button.usable ? 1 : 0.55,
          }}
        >
          <HostPip color={tint} hollow={!on} />
          <View
            style={{
              width: 7,
              height: 7,
              borderRadius: radii.sm,
              backgroundColor: DOT_COLOR(theme, dot),
            }}
          />
          <Text
            numberOfLines={1}
            style={{
              color: on ? colors.text : colors.textMuted,
              ...font.label,
              maxWidth: 140,
              fontWeight: on ? weight.semibold : weight.regular,
              textDecorationLine: on ? "none" : "line-through",
            }}
          >
            {button.label}
          </Text>
        </ChipButton>
      </Shake>
    );
  };
  return (
    <HostScrollView
      horizontal
      showsHorizontalScrollIndicator={false}
      style={{ flexGrow: 0, flexShrink: 0 }}
      contentContainerStyle={{
        gap: space[1.5],
        paddingHorizontal: space[3],
        paddingVertical: compact ? space[0.5] : space[2],
        alignItems: "center",
      }}
    >
      {hosts.buttons.map(chip)}
    </HostScrollView>
  );
}

// A second row for hosts with more than one Multica connection: one chip per connection, the one
// shown highlighted. With several hosts on show, each such host gets its own labelled group.
export function ConnectionSwitcher({
  theme,
  compact,
}: {
  theme: PluginTheme;
  compact: boolean;
}) {
  const colors = paletteOf(theme);
  const hosts = useShownHosts();
  const groups = hosts.shown
    .map((source) => ({ source, choices: hosts.connections(source.hostId) }))
    .filter((group) => group.choices.length > 1);
  if (groups.length === 0) return null;
  return (
    <HostScrollView
      horizontal
      showsHorizontalScrollIndicator={false}
      style={{ flexGrow: 0, flexShrink: 0 }}
      contentContainerStyle={{
        gap: space[1.5],
        paddingHorizontal: space[3],
        paddingBottom: compact ? space[0.5] : space[2],
        paddingTop: hosts.showButtons ? 0 : space[2],
        alignItems: "center",
      }}
    >
      {groups.map(({ source, choices }) => {
        const hostName = hosts.hostName(source.hostId);
        const shown = source.connection ?? DEFAULT_CONNECTION_ID;
        return (
          <View
            key={source.hostId}
            style={{
              flexDirection: "row",
              alignItems: "center",
              gap: space[1.5],
            }}
          >
            {hosts.multi ? (
              <Text style={{ color: colors.textMuted, ...font.caption }}>
                {hostName}
              </Text>
            ) : (
              <Icon
                name="Database"
                size={iconSize.sm}
                color={colors.textMuted}
              />
            )}
            {choices.map((choice) => {
              const selected = choice.id === shown;
              return (
                <ChipButton
                  key={choice.id}
                  compact={compact}
                  chipHeight={compact ? CONNECTION_CHIP_HEIGHT_COMPACT : 24}
                  accessibilityRole="button"
                  accessibilityLabel={
                    hosts.multi
                      ? `Connection ${choice.label} on ${hostName}`
                      : `Connection ${choice.label}`
                  }
                  accessibilityState={{ selected }}
                  onPress={() => hosts.setConnection(source.hostId, choice.id)}
                  chipStyle={{
                    height: compact ? CONNECTION_CHIP_HEIGHT_COMPACT : 24,
                    justifyContent: "center",
                    paddingHorizontal: space[2],
                    borderRadius: radii.md,
                    borderWidth: 1,
                    borderColor: selected
                      ? colors.selectedBorder
                      : colors.border,
                    backgroundColor: selected ? colors.selected : "transparent",
                  }}
                >
                  <Text
                    numberOfLines={1}
                    style={{
                      color: selected ? colors.text : colors.textMuted,
                      ...font.caption,
                      maxWidth: 140,
                      fontWeight: selected ? weight.semibold : weight.regular,
                    }}
                  >
                    {choice.label}
                  </Text>
                </ChipButton>
              );
            })}
          </View>
        );
      })}
    </HostScrollView>
  );
}

interface NavProps {
  theme: PluginTheme;
  compact: boolean;
  // What the screen shows now, to highlight it; null on the phone home screen and in the sidebar.
  current: { section: Section; view: BoardViewName } | null;
  // Wide layouts: the chat side panel is open (the Chat entry toggles it).
  chatOpen?: boolean;
  onNavigate(target: NavTarget): void;
  onBackToInbox?(): void;
  // The selected Multica sidebar is the Inbox (and its Search), so the navigation leaves them out.
  inboxInSidebar?: boolean;
  onNewIssue(): void;
  // The Chat button beside New issue: pops the chat open (panel, sheet) over whatever is showing.
  onChat?(): void;
}

function useTrees(sources: readonly Source[]) {
  return useQueries({
    queries: sources.map((source) => ({
      queryKey: keyFor(source, "tree"),
      queryFn: () => callOn(source, treeRpc, {}),
      staleTime: 60_000,
    })),
  });
}

function usePins(sources: readonly Source[]) {
  return useQueries({
    queries: sources.map((source) => ({
      queryKey: keyFor(source, "pins"),
      queryFn: () => callOn(source, pinsRpc, {}),
      staleTime: 60_000,
    })),
  });
}

function allProjects(tree: Tree): ProjectSummary[] {
  return [
    ...tree.folders.flatMap((folder) => folder.projects),
    ...tree.unfiled,
  ];
}

// Pinned first (in pin order), then by latest activity.
export function orderProjects(
  projects: readonly ProjectSummary[],
  pinnedIds: readonly string[],
): ProjectSummary[] {
  const pinned = pinnedIds.flatMap((id) =>
    projects.filter((project) => project.id === id),
  );
  const rest = projects
    .filter((project) => !pinnedIds.includes(project.id))
    .sort((a, b) =>
      (b.lastActivityAt ?? "").localeCompare(a.lastActivityAt ?? ""),
    );
  return [...pinned, ...rest];
}

export function Nav({
  theme,
  compact,
  current,
  chatOpen = false,
  onNavigate,
  onBackToInbox,
  inboxInSidebar = false,
  onNewIssue,
  onChat,
}: NavProps) {
  const colors = paletteOf(theme);
  const hosts = useShownHosts();
  const { total: unread } = useUnreadCounts(hosts.shown);
  const working = useWorking(hosts.shown);
  const needsReview = usePrNeedsReviewAcross(hosts.shown);
  const chatLists = useChatLists(hosts.shown);
  const chats = {
    unread: chatLists.unread,
    available: chatLists.supported.length > 0 || chatLists.loading,
  };
  const chatState = chatButtonState(chatLists.rows);
  const trees = useTrees(hosts.shown);
  const pins = usePins(hosts.shown);
  // Projects and Pinned hold still when a host answers late (SWE-1468, `useRailGroups`): a host shows
  // once its tree and pins have both answered. The column fills once, with the hosts complete on the
  // first such draw (soon after the first answer); any other fills the row held for it, collapsed. One
  // host shows as before.
  const answered = hosts.shown.map((_, index) => ({
    tree: trees[index]?.data !== undefined || Boolean(trees[index]?.error),
    pins: pins[index]?.data !== undefined || Boolean(pins[index]?.error),
  }));
  const railGroups = useRailGroups(hosts.shown.map(sourceKey), answered);
  const groups: RailGroup[] = hosts.multi ? railGroups : answered.map(() => "open");
  const treeOrder = hosts.multi ? railOrder(groups) : groups.map((_, index) => index);
  const pinOrder = treeOrder;
  const treeGroups = groups;
  const pinGroups = groups;
  // Late groups the reader opened, by "projects:" or "pinned:" and the host.
  const [openedGroups, setOpenedGroups] = useState<ReadonlySet<string>>(() => new Set());
  const toggleGroup = (key: string) =>
    setOpenedGroups((current) => {
      const next = new Set(current);
      if (!next.delete(key)) next.add(key);
      return next;
    });
  const { settings } = useViewSettings();
  const projectsOpen = settings.projectsOpen;
  // Multica's sidebar rows: 32 high, 12 in from an 8 px gutter. A phone keeps the type and grows
  // the row to a 44 pt tap.
  const rowHeight = compact ? heights.tap : heights.row;
  const pad = space[3];

  const row = (
    key: string,
    label: string,
    icon: string,
    active: boolean,
    onPress: () => void,
    trailing?: ReactNode,
    indent = 0,
    a11y = label,
  ) => (
    <Pressable
      key={key}
      accessibilityRole="button"
      accessibilityLabel={a11y}
      accessibilityState={{ selected: active }}
      onPress={(event) => {
        blurAfterPointerPress(event);
        onPress();
      }}
      style={{
        flexDirection: "row",
        alignItems: "center",
        gap: space[2.5],
        minHeight: rowHeight,
        paddingLeft: pad + indent,
        paddingRight: pad,
        marginHorizontal: space[2],
        borderRadius: radii.lg,
        backgroundColor: active ? colors.navActive : "transparent",
      }}
    >
      <Icon
        name={icon}
        size={iconSize.md}
        color={active ? colors.text : colors.textMuted}
      />
      <Text
        numberOfLines={1}
        style={{
          flex: 1,
          color: active ? colors.text : colors.text,
          ...font.body,
          fontWeight: active ? weight.medium : weight.regular,
        }}
      >
        {label}
      </Text>
      {trailing}
    </Pressable>
  );
  const count = (value: number, accent = false) =>
    value > 0 ? (
      <Text
        style={{
          color: accent ? colors.unread : colors.textMuted,
          ...font.caption,
          fontWeight: accent ? weight.semibold : weight.regular,
        }}
      >
        {value}
      </Text>
    ) : null;
  // Multica's section headers: sentence case, 12/16 medium, muted.
  const heading = (label: string) => (
    <Text
      key={`h-${label}`}
      style={{
        color: colors.textMuted,
        ...font.caption,
        fontWeight: weight.medium,
        paddingHorizontal: pad + space[2],
        paddingTop: space[4],
        paddingBottom: space[1.5],
      }}
    >
      {label}
    </Text>
  );
  const on = (section: Section) => current?.section === section;
  const tag = (hostId: string) =>
    hosts.multi ? (
      <HostTag theme={theme} label={hosts.label(hostId)} hostId={hostId} />
    ) : null;

  // The row a late host's group lives in: held (loading) until the host answers, then a toggle with
  // its count. Same height either way, so filling it moves nothing.
  const groupRow = (
    kind: "projects" | "pinned",
    hostId: string,
    group: "reserved" | "late",
    open: boolean,
    size: number | null,
    indent: number,
  ) => {
    const name = hosts.label(hostId);
    const what = kind === "projects" ? "projects" : "pinned";
    const a11y =
      group === "reserved"
        ? `Loading ${what} on ${name}`
        : size === null
          ? `${kind === "projects" ? "Projects" : "Pinned"} on ${name} didn't load`
          : `${open ? "Hide" : "Show"} ${size} ${what} on ${name}`;
    return row(
      `${kind}-group-${hostId}`,
      name,
      open ? "ChevronDown" : "ChevronRight",
      false,
      () => {
        if (group === "late" && size !== null) toggleGroup(`${kind}:${hostId}`);
      },
      <View style={{ flexDirection: "row", alignItems: "center", gap: space[1.5] }}>
        <HostPip color={hosts.tint(hostId, theme)} size={6} />
        {group === "late" ? (
          <Text style={{ color: colors.textMuted, ...font.caption }}>
            {size === null ? "!" : size}
          </Text>
        ) : null}
      </View>,
      indent,
      a11y,
    );
  };

  const issuesRows = hosts.multi
    ? hosts.shown.map((source) => (
        <StaleRow
          key={`issues-${source.hostId}`}
          stale={hosts.isStale(source.hostId)}
        >
          {row(
            `issues-${source.hostId}`,
            "Issues",
            "LayoutDashboard",
            on("board") &&
              hosts.board.hostId === source.hostId,
            () =>
              onNavigate({
                section: "board",
                view: "all",
                hostId: source.hostId,
              }),
            tag(source.hostId),
            0,
            `Issues on ${hosts.label(source.hostId)}`,
          )}
        </StaleRow>
      ))
    : [
        row(
          "issues",
          "Issues",
          "LayoutDashboard",
          on("board"),
          () => onNavigate({ section: "board", view: "all" }),
        ),
      ];

  const projectIndent = space[4] + space[0.5];
  const projectRows = projectsOpen
    ? treeOrder.flatMap((index) => {
        const source = hosts.shown[index]!;
        const tree = trees[index]?.data;
        const pinned = pins[index]?.data?.projectIds ?? [];
        const group = treeGroups[index]!;
        if (group === "hidden") return [];
        if (group === "reserved") return [groupRow("projects", source.hostId, "reserved", false, null, projectIndent)];
        const opened = group === "late" && Boolean(tree) && openedGroups.has(`projects:${source.hostId}`);
        if (group === "late" && !opened) {
          const toggle = groupRow("projects", source.hostId, "late", false, tree ? allProjects(tree).length : null, projectIndent);
          return hosts.isStale(source.hostId) ? [<StaleRow key={`ps-${source.hostId}`} stale>{toggle}</StaleRow>] : [toggle];
        }
        if (!tree) return [];
        const header = group === "late"
          ? [groupRow("projects", source.hostId, "late", true, allProjects(tree).length, projectIndent)]
          : hosts.multi
          ? [
              <View
                key={`ph-${source.hostId}`}
                style={{
                  flexDirection: "row",
                  alignItems: "center",
                  gap: space[1.5],
                  paddingLeft: pad + 34,
                  paddingTop: space[1.5],
                }}
              >
                <HostPip color={hosts.tint(source.hostId, theme)} size={6} />
                <Text style={{ color: colors.textMuted, ...font.micro }}>
                  {hosts.label(source.hostId)}
                </Text>
              </View>,
            ]
          : [];
        const items = [
          ...header,
          ...orderProjects(allProjects(tree), pinned).map((project) =>
            row(
              `p-${source.hostId}-${project.id}`,
              project.title,
              "Folder",
              false,
              () =>
                onNavigate({
                  section: "board",
                  view: "all",
                  hostId: source.hostId,
                  selection: selectionKey({ kind: "project", id: project.id }),
                }),
              pinned.includes(project.id) ? (
                <StarIcon filled size={iconSize.xs} color={colors.star} />
              ) : (
                count(project.issueCount)
              ),
              projectIndent,
              `Project ${project.title}`,
            ),
          ),
        ];
        return hosts.isStale(source.hostId)
          ? [
              <StaleRow key={`ps-${source.hostId}`} stale>
                {items}
              </StaleRow>,
            ]
          : items;
      })
    : [];

  const pinnedRows = pinOrder.flatMap((index) => {
    const source = hosts.shown[index]!;
    const data: Pins | undefined = pins[index]?.data;
    const tree = trees[index]?.data;
    const group = pinGroups[index]!;
    if (group === "hidden") return [];
    if (group === "reserved") return [groupRow("pinned", source.hostId, "reserved", false, null, 0)];
    const projects = tree ? allProjects(tree) : [];
    // What a late group counts: the rows it would show (a pinned project needs the host's tree).
    const size = data ? data.projectIds.filter((id) => projects.some((item) => item.id === id)).length + (data.issues ?? []).length : null;
    const opened = group === "late" && size !== null && openedGroups.has(`pinned:${source.hostId}`);
    if (group === "late" && !opened) return [groupRow("pinned", source.hostId, "late", false, size, 0)];
    if (!data) return [];
    return [
      ...(group === "late" ? [groupRow("pinned", source.hostId, "late", true, size, 0)] : []),
      ...data.projectIds.flatMap((id) => {
        const project = projects.find((item) => item.id === id);
        if (!project) return [];
        return [
          row(
            `pin-p-${source.hostId}-${id}`,
            project.title,
            "Star",
            false,
            () =>
              onNavigate({
                section: "board",
                view: "all",
                hostId: source.hostId,
                selection: selectionKey({ kind: "project", id }),
              }),
            tag(source.hostId),
            0,
            `Pinned project ${project.title}`,
          ),
        ];
      }),
      ...(data.issues ?? []).map((issue) =>
        row(
          `pin-i-${source.hostId}-${issue.id}`,
          `${issue.identifier} ${issue.title}`,
          "CircleDot",
          false,
          () =>
            onNavigate({
              section: "ticket",
              ticket: {
                ...source,
                issueId: issue.id,
                identifier: issue.identifier,
                title: issue.title,
              },
            }),
          tag(source.hostId),
          0,
          `Pinned issue ${issue.identifier}`,
        ),
      ),
    ];
  });

  return (
    <View
      style={{
        flex: 1,
        backgroundColor: compact ? colors.page : colors.sidebar,
      }}
    >
      {onBackToInbox && row("back-inbox", "Back to Inbox", "ArrowLeft", false, onBackToInbox)}
      <HostButtons theme={theme} compact={compact} />
      <ConnectionSwitcher theme={theme} compact={compact} />
      <ScrollView
        style={{ flex: 1 }}
        contentContainerStyle={{
          paddingBottom: space[4],
          paddingTop: space[0.5],
        }}
      >
        <View
          style={{
            flexDirection: "row",
            alignItems: "center",
            gap: space[1.5],
            paddingHorizontal: space[2],
            paddingTop: space[1.5],
            paddingBottom: space[1.5],
          }}
        >
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="New issue"
            onPress={(event) => {
              blurAfterPointerPress(event);
              onNewIssue();
            }}
            style={{
              flex: 1,
              flexDirection: "row",
              alignItems: "center",
              justifyContent: "center",
              gap: space[1.5],
              height: compact ? heights.tap : heights.row,
              borderRadius: radii.lg,
              borderWidth: 1,
              borderColor: colors.border,
              backgroundColor: colors.page,
            }}
          >
            <Icon name="Plus" size={iconSize.md} color={colors.text} />
            <Text
              style={{
                color: colors.text,
                ...font.body,
                fontWeight: weight.medium,
              }}
            >
              New issue
            </Text>
            <KeyHint action="issue.create" />
          </Pressable>
          {onChat && chatLists.supported.length > 0 ? (
            <ChatButton
              theme={theme}
              variant="rail"
              size={compact ? heights.tap : heights.row}
              open={chatOpen}
              state={chatState}
              onPress={onChat}
            />
          ) : null}
        </View>
        {!onBackToInbox && !inboxInSidebar && row(
          "inbox",
          "Inbox",
          "Inbox",
          on("inbox"),
          () => onNavigate({ section: "inbox" }),
          count(unread, true),
          0,
          `Inbox, ${unread} unread`,
        )}
        {!onBackToInbox && !inboxInSidebar && row(
          "search",
          "Search",
          "Search",
          on("search"),
          () => onNavigate({ section: "search" }),
          <KeyHint action="search" />,
          0,
          "Open Search",
        )}
        {chats.available
          ? row(
              "chat",
              "Chat",
              "MessageCircle",
              // Only the screen shown is selected (issue #154); the open panel shows on the Chat button.
              on("chat"),
              () => onNavigate({ section: "chat" }),
              count(chats.unread, true),
              0,
              `Chat, ${chats.unread} unread`,
            )
          : null}
        {row(
          "working",
          "Working",
          "Activity",
          on("working"),
          () => onNavigate({ section: "working" }),
          count(working.running),
          0,
          working.waiting > 0
            ? `Working, ${working.waiting} waiting on you, ${working.running - working.waiting} running`
            : `Working, ${working.running} running`,
        )}
        {heading("Workspace")}
        {issuesRows}
        {row(
          "projects",
          "Projects",
          projectsOpen ? "ChevronDown" : "ChevronRight",
          false,
          () =>
            updateViewSettings((current) => ({
              ...current,
              projectsOpen: !current.projectsOpen,
            })),
          null,
          0,
          projectsOpen ? "Hide projects" : "Show projects",
        )}
        {projectRows}
        {row(
          "prs",
          "Pull requests",
          "GitPullRequest",
          on("prs"),
          () => onNavigate({ section: "prs" }),
          count(needsReview),
          0,
          `Pull requests, ${needsReview} need your review`,
        )}
        {!onBackToInbox && row("agents", "Agents", "Bot", on("agents"), () =>
          onNavigate({ section: "agents" }),
        )}
        {pinnedRows.length > 0 && heading("Pinned")}
        {pinnedRows}
        <PaseoSection theme={theme} compact={compact} />
      </ScrollView>
    </View>
  );
}
