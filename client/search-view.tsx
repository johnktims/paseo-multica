// Search (issue #61): one input that searches every host that is on (each with the connection it
// shows) through `multica issue search`, plus projects, agents and open pull requests from what each
// host has already loaded. A screen of its own on a phone, the Multica screen's main area on wide
// layouts. Each host's answer shows as it arrives; a host that fails or is slow gets its own row and
// never holds up the others. Ordering and the stale-answer guard live in search-model.ts.
import { countRender } from "./perf";
import type { PluginTheme } from "@getpaseo/plugin";
import { Icon, Loading } from "@getpaseo/plugin/client/ui";
import { keepPreviousData, useQueries } from "@tanstack/react-query";
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { Platform, Pressable, ScrollView, Text, View, type NativeSyntheticEvent, type TextInput as NativeTextInput, type TextInputKeyPressEventData } from "react-native";
import { agentsRpc, DEFAULT_CONNECTION_ID, prListRpc, searchRpc, treeRpc, type AgentSummary, type PrListRow, type RecentTicket, type SearchHit } from "../shared/contracts";
import { Avatar } from "./avatar";
import { HostTag } from "./host-tag";
import { useShownHosts } from "./hosts";
import { KeyboardAwareView, TextInput } from "./keyboard";
import { isOfflineError } from "./host-error";
import { rememberTicketHint } from "./ticket-hint";
import { HostDownBanner, ListError } from "./list-state";
import { timeAgo } from "./format";
import { DEBOUNCE_MS, FIRST_PAGE, isFresh, matchAgents, matchLabel, matchProjects, matchPrs, MAX_PAGE, mergeHits, MORE_PAGE, narrowAnswer, moveHighlight, searchTerm, splitHits, type HostAnswer, type MergedHit } from "./search-model";
import { ActiveTicketsView } from "./active-tickets-view";
import { clearSearchRecents, rememberQuery, searchMemory, useSearchSettings } from "./search-prefs";
import { onlyScope, scopedSources, showKindChoice, toggleScope, type SearchKind, type SearchSession } from "./search-session";
import { KeyHint, useShortcut, useShortcutScope } from "./shortcut-runtime";
import { callOn, keyFor, parseSourceKey, sourceKey, type Source } from "./source";
import { StatusIcon } from "./status-icon";
import { TapTarget } from "./tap-target";
import { font, heights, iconSize, radii, space, weight } from "./tokens";
import { paletteOf } from "./palette";
import { useFabInset } from "./chat-panel";
import { ScreenBar } from "./screen-bar";

// A host that doesn't answer in this time gets an error row (a stopped daemon may never answer).
const HOST_TIMEOUT_MS = 15_000;
// Wide layouts: the input and the list in one readable column.
const WIDE_WIDTH = 920;
// On the web the browser draws its own focus outline inside the container, which draws one of its
// own; react-native-web reads this style, native ignores it.
const NO_OUTLINE = (Platform.OS === "web" ? { outlineStyle: "none", outlineWidth: 0 } : {}) as object;

export interface SearchOpen {
  ticket(source: Source, ticket: { issueId: string; identifier: string; title?: string }): void;
  pr(source: Source, row: PrListRow): void;
  project(source: Source, projectId: string): void;
  agent(source: Source, agent: AgentSummary): void;
}

interface SearchViewProps {
  theme: PluginTheme;
  compact: boolean;
  open: SearchOpen;
  // Each new value focuses the input (the `/` shortcut while Search is already shown).
  focusRequest?: number;
  // Esc on an empty input (wide layouts): leave Search.
  onClose?(): void;
  onOpenActive?(ticket: RecentTicket): void;
  // The Inbox sidebar's search (SWE-2523): its own session (search-session.ts) with a source picker
  // in place and All / Tickets, kept across opening a result; it never writes the device's recents.
  session?: SearchSession;
  // A hardware keyboard drives it although the layout is narrow (the sidebar on a wide screen): the
  // highlighted row shows and Enter opens it.
  keyboard?: boolean;
}

function withTimeout<T>(promise: Promise<T>, what: string): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`${what} didn't answer in ${HOST_TIMEOUT_MS / 1000} seconds`)), HOST_TIMEOUT_MS);
    promise.then(
      (value) => {
        clearTimeout(timer);
        resolve(value);
      },
      (error: unknown) => {
        clearTimeout(timer);
        reject(error);
      },
    );
  });
}

// The host's words, without the transport's request details.
function reason(error: Error): string {
  return error.message.replace(/\s+requestType=.*$/s, "").replace(/^Request failed:\s*/, "");
}

function useDebounced<T>(value: T, ms: number): T {
  const [settled, setSettled] = useState(value);
  useEffect(() => {
    const timer = setTimeout(() => setSettled(value), ms);
    return () => clearTimeout(timer);
  }, [value, ms]);
  return settled;
}

// A row the keyboard can highlight and Enter opens.
interface Row {
  key: string;
  open(): void;
}

// What a Search keeps between mounts: the sidebar's session, or the Search screen's memory.
type Memory = Pick<SearchSession, "text" | "scrollY" | "limits"> & Partial<Pick<SearchSession, "highlight" | "scope" | "kind">>;

export function SearchView({ theme, compact, open, focusRequest, onClose, onOpenActive, session, keyboard = false }: SearchViewProps) {
  countRender("SearchView");
  const colors = paletteOf(theme);
  const hosts = useShownHosts();
  const [localMemory] = useState(() => ({ text: "", scrollY: 0, limits: {} as Record<string, number> }));
  const memory: Memory = session ?? (onOpenActive ? localMemory : searchMemory());
  const scoped = Boolean(session);
  // The sidebar's session stays out of the device's recents (Search's own list).
  const remember = scoped ? () => {} : rememberQuery;
  const { settings } = useSearchSettings();
  const [text, setTextState] = useState(memory.text);
  const typed = searchTerm(text);
  // The term searched: what is typed, once typing pauses. Clearing the input clears it at once.
  const debounced = useDebounced(typed, DEBOUNCE_MS);
  const term = typed === null ? null : debounced;
  const [limits, setLimitsState] = useState<Record<string, number>>(memory.limits ?? {});
  const setLimits = (change: (current: Record<string, number>) => Record<string, number>) =>
    setLimitsState((current) => (memory.limits = change(current)));
  const viewport = useRef(0);
  const [highlight, setHighlightState] = useState<string | null>(memory.highlight ?? null);
  const setHighlight = (next: string | null) => {
    if (session) session.highlight = next;
    setHighlightState(next);
  };
  const [kind, setKindState] = useState<SearchKind>(memory.kind ?? "all");
  const setKind = (next: SearchKind) => {
    if (session) session.kind = next;
    setKindState(next);
  };
  const [chosenScope, setScopeState] = useState<string[] | null>(memory.scope ?? null);
  const setScope = (next: string[] | null) => {
    if (session) session.scope = next;
    // Show more starts again for the new sources, on screen and in the session alike.
    setLimits(() => ({}));
    setScopeState(next);
  };
  // The source picker, in place above the results (which keep their place under it).
  const [picking, setPicking] = useState(false);
  const [inputFocused, setInputFocused] = useState(false);
  const input = useRef<NativeTextInput>(null);
  const scroll = useRef<ScrollView>(null);
  const fabInset = useFabInset();
  const restored = useRef(memory.scrollY === 0);

  function setText(next: string) {
    memory.text = next;
    setTextState(next);
  }

  // A new query starts at the top (but not on mount: back from a result keeps the place).
  const firstTerm = useRef(true);
  useEffect(() => {
    // Back from a result keeps the row picked too.
    if (firstTerm.current) firstTerm.current = false;
    else {
      setHighlight(null);
      setLimits(() => ({}));
      memory.scrollY = 0;
      scroll.current?.scrollTo({ y: 0, animated: false });
    }
  }, [term]);

  useEffect(() => {
    if (focusRequest) input.current?.focus();
  }, [focusRequest]);

  const sourceName = ({ hostId, connection }: Source) => {
    const name = hosts.hostName(hostId);
    const workspace = hosts.connections(hostId).find((item) => item.id === (connection ?? DEFAULT_CONNECTION_ID))?.label;
    return workspace && workspace !== name ? `${name} · ${workspace}` : name;
  };
  // The sidebar searches the sources its session chose among those on (never the Inbox's choice
  // itself, which the picker leaves alone); the Search screen every source on.
  const allKeys = hosts.shown.map(sourceKey);
  const { sources, missing } = scoped ? scopedSources(hosts.shown, chosenScope) : { sources: hosts.shown, missing: [] as string[] };
  const sourceNames = scoped ? sources.map(sourceName) : [];
  const canChooseSources = scoped && (hosts.shown.length > 1 || chosenScope !== null);
  const keys = sources.map(sourceKey);
  const answers = useQueries({
    queries: sources.map((source, index) => {
      const key = keys[index];
      const limit = limits[key] ?? FIRST_PAGE;
      return {
        queryKey: keyFor(source, "search-hits", term, limit),
        queryFn: async (): Promise<HostAnswer & { limit: number }> => {
          const hits = await withTimeout(callOn(source, searchRpc, { query: term!, includeClosed: true, limit }), hosts.label(source.hostId));
          return { source: key, term: term!, hits, limit };
        },
        enabled: term !== null,
        staleTime: 30_000,
        retry: false,
        // While a new query runs, the last answer stays in the cache's hands; isFresh keeps it out of
        // the list unless it answered this query (Show more keeps the rows already shown).
        placeholderData: keepPreviousData,
      };
    }),
  });
  // What each host has loaded already (the navigation's queries): no call per keystroke.
  const trees = useQueries({ queries: sources.map((source) => ({ queryKey: keyFor(source, "tree"), queryFn: () => callOn(source, treeRpc, {}), staleTime: 60_000 })) });
  const agentLists = useQueries({ queries: sources.map((source) => ({ queryKey: keyFor(source, "agents"), queryFn: () => callOn(source, agentsRpc, {}), staleTime: 60_000 })) });
  const prLists = useQueries({ queries: sources.map((source) => ({ queryKey: keyFor(source, "pr-list"), queryFn: () => callOn(source, prListRpc, {}), staleTime: 60_000, refetchInterval: 120_000 })) });

  const answerKey = answers.map((answer) => `${answer.dataUpdatedAt}:${answer.data?.term ?? ""}`).join(",");
  // Each host's answer for what is typed, or its last one narrowed to it while the new one is on its
  // way (search-model.ts narrowAnswer): the list follows every key.
  const merged = useMemo(
    () => mergeHits(answers.flatMap((answer) => (answer.data ? [narrowAnswer(answer.data, typed)].filter((one) => one !== null) : [])), typed),
    [answerKey, typed],
  );
  const allLocal = useMemo(() => {
    if (term === null) return { projects: [], prs: [], agents: [] };
    return {
      projects: matchProjects(sources.map((source, index) => ({ source: keys[index], tree: trees[index]?.data })), term),
      prs: matchPrs(sources.map((source, index) => ({ source: keys[index], rows: prLists[index]?.data?.rows })), term),
      agents: matchAgents(sources.map((source, index) => ({ source: keys[index], agents: agentLists[index]?.data })), term),
    };
  }, [term, keys.join(","), trees.map((q) => q.dataUpdatedAt).join(), prLists.map((q) => q.dataUpdatedAt).join(), agentLists.map((q) => q.dataUpdatedAt).join()]);
  // Tickets: the projects, pull requests and agents stay matched but out of the list.
  const others = allLocal.projects.length + allLocal.prs.length + allLocal.agents.length;
  const local = kind === "tickets" ? { projects: [], prs: [], agents: [] } : allLocal;

  // Closed tickets always come too (as in Multica's own search), under their own heading.
  const { exact, open: rest, closed } = useMemo(() => splitHits(merged), [merged]);

  function openTicket(row: { source: string; issueId: string; identifier: string; title?: string }) {
    setHighlight(`t:${row.source}:${row.issueId}`);
    remember(text);
    rememberTicketHint(row.issueId, { identifier: row.identifier, title: row.title });
    open.ticket(parseSourceKey(row.source), { issueId: row.issueId, identifier: row.identifier, ...(row.title ? { title: row.title } : {}) });
  }

  const ticketRow = (row: MergedHit): Row => ({ key: `t:${row.source}:${row.hit.id}`, open: () => openTicket({ source: row.source, issueId: row.hit.id, identifier: row.hit.identifier, title: row.hit.title }) });
  const rows: Row[] =
    term === null
      ? (onOpenActive ? [] : settings.tickets).map((ticket) => ({ key: `r:${ticket.source}:${ticket.issueId}`, open: () => open.ticket(parseSourceKey(ticket.source), { issueId: ticket.issueId, identifier: ticket.identifier, title: ticket.title }) }))
      : [
          ...exact.map(ticketRow),
          ...local.projects.map((project) => ({ key: `p:${project.source}:${project.id}`, open: () => (remember(text), open.project(parseSourceKey(project.source), project.id)) })),
          ...local.prs.map((match) => ({ key: `pr:${match.source}:${match.row.repo}#${match.row.number}`, open: () => (remember(text), open.pr(parseSourceKey(match.source), match.row)) })),
          ...local.agents.map((match) => ({ key: `a:${match.source}:${match.agent.id}`, open: () => (remember(text), open.agent(parseSourceKey(match.source), match.agent)) })),
          ...rest.map(ticketRow),
          ...closed.map(ticketRow),
        ];
  const rowKeys = rows.map((row) => row.key);
  // The highlighted row: the one moved to, else the first (Enter opens the top hit).
  const current = moveHighlight(rowKeys, highlight, 0);
  // Wide layouts and a keyboard in the sidebar always; the sidebar on touch once a row was picked,
  // so coming back from it shows which one it was.
  const showHighlight = !compact || keyboard || (scoped && highlight !== null);

  function move(delta: number) {
    const next = moveHighlight(rowKeys, current, delta);
    setHighlight(next);
  }

  function openHighlighted() {
    const row = rows.find((item) => item.key === current);
    if (!row) return;
    setHighlight(row.key);
    row.open();
  }
  // A tap picks the row too: it stays highlighted when the result is left.
  const pick = (key: string, go: () => void) => () => {
    setHighlight(key);
    go();
  };

  // J / K / Enter while the input doesn't have focus (Paseo keeps letter keys from firing while you
  // type, and Enter inside the input is the input's own, below).
  const scope = useShortcutScope("search", !inputFocused);
  useShortcut("search.next", () => move(1), { scope });
  useShortcut("search.previous", () => move(-1), { scope });
  useShortcut("search.open", () => openHighlighted(), { scope });

  // In the input: arrows move, Esc clears and then leaves (wide layouts), on a hardware keyboard
  // where the runtime reports the key (the web).
  function onKeyPress(event: NativeSyntheticEvent<TextInputKeyPressEventData>) {
    const key = event.nativeEvent.key;
    if (key === "ArrowDown" || key === "ArrowUp") {
      event.preventDefault();
      move(key === "ArrowDown" ? 1 : -1);
    } else if (key === "Escape") {
      if (picking) setPicking(false);
      else if (text) setText("");
      else if (onClose) onClose();
      else input.current?.blur();
    }
  }

  const label = (source: string) => hosts.label(parseSourceKey(source).hostId);
  const tag = (source: string) => (hosts.multi ? <HostTag theme={theme} label={label(source)} hostId={parseSourceKey(source).hostId} /> : null);
  const pad = compact ? space[3] : space[4];

  // Multica's list rows: 36 high, 16 in.
  const rowStyle = (key: string, pressed: boolean) => ({
    flexDirection: "row" as const,
    alignItems: "center" as const,
    gap: space[2.5],
    minHeight: compact ? heights.tap : heights.listRow,
    paddingVertical: space[1.5],
    paddingHorizontal: pad,
    borderBottomWidth: 1,
    borderBottomColor: colors.divider,
    backgroundColor: pressed || (showHighlight && key === current) ? colors.selected : colors.page,
  });

  const heading = (title: string, trailing?: ReactNode) => (
    <View key={`h-${title}`} style={{ flexDirection: "row", alignItems: "center", paddingHorizontal: pad, paddingTop: space[4], paddingBottom: space[1.5], borderBottomWidth: 1, borderBottomColor: colors.divider }}>
      <Text accessibilityRole="header" style={{ flex: 1, color: colors.textMuted, ...font.caption, fontWeight: weight.medium }}>
        {title}
      </Text>
      {trailing}
    </View>
  );

  const hitView = (row: MergedHit) => {
    const { hit } = row;
    const key = `t:${row.source}:${hit.id}`;
    const where = matchLabel(hit.matchSource);
    const meta = [hit.projectName, hit.assigneeName].filter(Boolean).join(" · ");
    return (
      <Pressable key={key} accessibilityRole="button" accessibilityLabel={`${hit.identifier}: ${hit.title}${hosts.multi ? `, on ${label(row.source)}` : ""}`} accessibilityState={{ selected: showHighlight && key === current }} testID={showHighlight && key === current ? "search-row-highlighted" : undefined} onPress={() => openTicket({ source: row.source, issueId: hit.id, identifier: hit.identifier, title: hit.title })} style={({ pressed }) => rowStyle(key, pressed)}>
        <StatusIcon theme={theme} category={hit.statusCategory} label={hit.statusName} size={iconSize.sm} />
        <View style={{ flex: 1, gap: space[0.5] }}>
          <View style={{ flexDirection: "row", alignItems: "center", gap: space[2] }}>
            <Text style={{ color: colors.textMuted, ...font.caption, fontWeight: row.exact ? weight.semibold : weight.medium }}>{hit.identifier}</Text>
            <Text numberOfLines={1} style={{ flex: 1, color: colors.text, ...font.body, fontWeight: row.exact ? weight.semibold : weight.regular }}>
              {hit.title}
            </Text>
            {!compact && tag(row.source)}
            {hit.updatedAt ? <Text style={{ color: colors.textMuted, ...font.caption }}>{timeAgo(hit.updatedAt)}</Text> : null}
          </View>
          {(where || meta || (compact && hosts.multi)) && (
            <View style={{ flexDirection: "row", alignItems: "center", gap: space[1.5] }}>
              {hit.assigneeName ? <Avatar theme={theme} name={hit.assigneeName} emoji={hit.assigneeEmoji} size={14} /> : null}
              <Text numberOfLines={1} style={{ flex: 1, color: colors.textMuted, ...font.caption }}>
                {meta}
                {where ? (
                  <Text style={{ fontStyle: "italic" }}>
                    {meta ? " · " : ""}
                    {where}
                    {hit.snippet ? `: ${hit.snippet}` : ""}
                  </Text>
                ) : null}
              </Text>
              {compact && tag(row.source)}
            </View>
          )}
        </View>
      </Pressable>
    );
  };

  // A project, pull request, agent or recent ticket: on a phone the detail gets a line of its own.
  const simpleRow = (key: string, icon: ReactNode, title: string, detail: string | null, source: string | null, a11y: string, onPress: () => void, lead?: string) => (
    <Pressable key={key} accessibilityRole="button" accessibilityLabel={a11y} accessibilityState={{ selected: showHighlight && key === current }} testID={showHighlight && key === current ? "search-row-highlighted" : undefined} onPress={pick(key, onPress)} style={({ pressed }) => rowStyle(key, pressed)}>
      {icon}
      {compact ? (
        <View style={{ flex: 1, gap: space[0.5] }}>
          <Text numberOfLines={1} style={{ color: colors.text, ...font.body }}>
            {lead ? <Text style={{ color: colors.textMuted, ...font.caption, fontWeight: weight.medium }}>{`${lead}  `}</Text> : null}
            {title}
          </Text>
          {detail ? (
            <Text numberOfLines={1} style={{ color: colors.textMuted, ...font.caption }}>
              {detail}
            </Text>
          ) : null}
        </View>
      ) : (
        <Text numberOfLines={1} style={{ flex: 1, color: colors.text, ...font.body }}>
          {lead ? <Text style={{ color: colors.textMuted, ...font.caption, fontWeight: weight.medium }}>{`${lead}  `}</Text> : null}
          {title}
          {detail ? <Text style={{ color: colors.textMuted, ...font.caption }}>{`  ${detail}`}</Text> : null}
        </Text>
      )}
      {source ? tag(source) : null}
    </Pressable>
  );

  // Per host: searching, failed, not searched (on but unusable), and Show more.
  const hostRows = sources.flatMap((source, index) => {
    const query = answers[index];
    const name = hosts.label(source.hostId);
    const key = keys[index];
    if (term === null || !query || hosts.isStale(source.hostId)) return [];
    const fresh = isFresh(query.data, term);
    if (query.error && !query.isFetching) {
      return [<ListError key={`e-${key}`} theme={theme} where={hosts.multi ? name : null} host={name} message={isOfflineError(reason(query.error)) ? reason(query.error) : `Couldn't search: ${reason(query.error)}`} onRetry={() => void query.refetch()} />];
    }
    if (query.isFetching && !fresh) {
      return [
        <View key={`l-${key}`} accessibilityLabel={`Searching ${name}`} style={{ flexDirection: "row", alignItems: "center", gap: space[2], paddingHorizontal: pad, paddingVertical: space[2] }}>
          <Loading />
          <Text style={{ color: colors.textMuted, ...font.caption }}>{hosts.multi ? `Searching ${name}…` : "Searching…"}</Text>
        </View>,
      ];
    }
    const data = query.data;
    if (fresh && data && data.hits.length >= data.limit && data.limit < MAX_PAGE) {
      return [
        <Pressable
          key={`m-${key}`}
          accessibilityRole="button"
          accessibilityLabel={hosts.multi ? `Show more from ${name}` : "Show more"}
          disabled={query.isFetching}
          onPress={() => setLimits((current) => ({ ...current, [key]: Math.min(data.limit + MORE_PAGE, MAX_PAGE) }))}
          style={({ pressed }) => ({ flexDirection: "row", alignItems: "center", gap: space[1.5], paddingHorizontal: pad, paddingVertical: space[2.5], backgroundColor: pressed ? colors.pressed : "transparent" })}
        >
          <Icon name="ChevronDown" size={iconSize.sm} color={colors.link} />
          <Text style={{ color: colors.link, ...font.label }}>{query.isFetching ? "Loading more…" : hosts.multi ? `Show more from ${name}` : "Show more"}</Text>
        </Pressable>,
      ];
    }
    return [];
  });
  const unusable = hosts.showButtons
    ? hosts.buttons
        .filter((button) => !button.usable && hosts.isOn(button.id))
        .map((button) => (
          <View key={`u-${button.id}`} accessibilityLabel={`Not searched: ${button.label}`} style={{ flexDirection: "row", alignItems: "center", gap: space[2], paddingHorizontal: pad, paddingVertical: space[2] }}>
            <Icon name="CloudOff" size={iconSize.sm} color={colors.textMuted} />
            <Text style={{ flex: 1, color: colors.textMuted, ...font.caption }}>
              {button.reason?.includes(button.label) ? `Not searched: ${button.reason}` : `Not searched: ${button.label}${button.reason ? ` (${button.reason})` : ""}`}
            </Text>
          </View>
        ))
    : [];

  const anyFetching = answers.some((query) => query.isFetching);
  const anyAnswered = answers.some((query) => isFresh(query.data, term));
  // Not while the typed text waits for its own answer (the narrowed list may be empty for now).
  const nothing = term !== null && typed === term && rows.length === 0 && !anyFetching && anyAnswered;
  // No results is not the same as a source that failed, isn't reachable or was left out.
  const incomplete = missing.length > 0 || unusable.length > 0 || answers.some((query) => Boolean(query.error)) || sources.some((source) => hosts.isStale(source.hostId));

  let body: ReactNode;
  // Sources, in place above the results, which keep their rows and place under it: every source on,
  // ticked when this search covers it.
  let picker: ReactNode = null;
  if (picking && scoped) {
    const chosen = new Set(sources.map(sourceKey));
    picker = (
      <View testID="search-source-picker" style={{ borderBottomWidth: 1, borderBottomColor: colors.divider }}>
        {heading(
          "Search these sources",
          <Pressable accessibilityRole="button" accessibilityLabel="Done choosing sources" onPress={() => setPicking(false)} style={{ minHeight: compact ? heights.tap : heights.button, minWidth: compact ? heights.tap : 0, alignItems: "center", justifyContent: "center", paddingHorizontal: space[1] }}>
            <Text style={{ ...font.label, color: colors.link }}>Done</Text>
          </Pressable>,
        )}
        {hosts.shown.map((source) => {
          const key = sourceKey(source);
          const on = chosen.has(key);
          const name = sourceName(source);
          return (
            <View key={`s-${key}`} style={rowStyle(`s-${key}`, false)}>
              <Pressable accessibilityRole="checkbox" accessibilityLabel={`Search ${name}`} accessibilityState={{ checked: on }} aria-checked={on}
                onPress={() => setScope(toggleScope(allKeys, chosenScope, key))}
                style={{ flex: 1, flexDirection: "row", alignItems: "center", gap: space[2.5], minHeight: compact ? heights.tap : heights.listRow }}>
                <View style={{ width: iconSize.md, height: iconSize.md, borderRadius: radii.sm, borderWidth: 1, borderColor: on ? colors.primary : colors.inputBorder, backgroundColor: on ? colors.primary : "transparent", alignItems: "center", justifyContent: "center" }}>
                  {on ? <Icon name="Check" size={iconSize.xs} color={colors.primaryText} /> : null}
                </View>
                <Text numberOfLines={1} style={{ flex: 1, color: colors.text, ...font.body }}>{name}</Text>
              </Pressable>
              {hosts.shown.length > 1 && (
                <Pressable accessibilityRole="button" accessibilityLabel={`Search only ${name}`} onPress={() => setScope(onlyScope(allKeys, key))} style={{ minHeight: compact ? heights.tap : heights.button, minWidth: compact ? heights.tap : 0, alignItems: "center", justifyContent: "center", paddingHorizontal: space[1] }}>
                  <Text style={{ ...font.caption, color: colors.link }}>Only</Text>
                </Pressable>
              )}
            </View>
          );
        })}
        <Text style={{ color: colors.textMuted, ...font.caption, paddingHorizontal: pad, paddingVertical: space[2.5] }}>For this search only. The Inbox keeps its hosts and workspaces.</Text>
      </View>
    );
  }
  if (term === null) {
    const tooShort = text.trim().length > 0;
    body = onOpenActive ? (
      <>
        {heading("Active tickets")}
        <ActiveTicketsView theme={theme} onOpen={onOpenActive} />
      </>
    ) : (
      <>
        {tooShort && <Text style={{ color: colors.textMuted, ...font.label, paddingHorizontal: pad, paddingVertical: space[3] }}>Type at least two characters, or a ticket key like LUM-12.</Text>}
        {settings.queries.length > 0 &&
          heading(
            "Recent searches",
            <Pressable accessibilityRole="button" accessibilityLabel="Clear recent searches and tickets" onPress={clearSearchRecents} hitSlop={8}>
              <Text style={{ color: colors.link, ...font.caption }}>Clear</Text>
            </Pressable>,
          )}
        {settings.queries.length > 0 && (
          <View style={{ flexDirection: "row", flexWrap: "wrap", gap: space[1.5], paddingHorizontal: pad, paddingVertical: space[2.5] }}>
            {settings.queries.map((query) => (
              <Pressable
                key={query}
                accessibilityRole="button"
                accessibilityLabel={`Search again: ${query}`}
                onPress={() => setText(query)}
                style={({ pressed }) => ({ flexDirection: "row", alignItems: "center", gap: space[1], paddingHorizontal: space[2.5], paddingVertical: compact ? space[2] : space[1], borderRadius: radii.full, borderWidth: 1, borderColor: colors.border, backgroundColor: pressed ? colors.pressed : colors.surface })}
              >
                <Icon name="History" size={iconSize.xs} color={colors.textMuted} />
                <Text numberOfLines={1} style={{ color: colors.text, ...font.label, maxWidth: 220 }}>
                  {query}
                </Text>
              </Pressable>
            ))}
          </View>
        )}
        {settings.tickets.length > 0 &&
          heading(
            "Recently opened",
            settings.queries.length === 0 ? (
              <Pressable accessibilityRole="button" accessibilityLabel="Clear recent searches and tickets" onPress={clearSearchRecents} hitSlop={8}>
                <Text style={{ color: colors.link, ...font.caption }}>Clear</Text>
              </Pressable>
            ) : undefined,
          )}
        {settings.tickets.map((ticket: RecentTicket) =>
          simpleRow(
            `r:${ticket.source}:${ticket.issueId}`,
            <Icon name="Clock" size={iconSize.md} color={colors.textMuted} />,
            ticket.title,
            null,
            hosts.multi ? ticket.source : null,
            `Recently opened ${ticket.identifier}: ${ticket.title}`,
            () => open.ticket(parseSourceKey(ticket.source), { issueId: ticket.issueId, identifier: ticket.identifier, title: ticket.title }),
            ticket.identifier,
          ),
        )}
        {!tooShort && settings.queries.length === 0 && settings.tickets.length === 0 && (
          <View style={{ alignItems: "center", gap: space[1.5], paddingVertical: space[8], paddingHorizontal: space[6] }}>
            <Text style={{ color: colors.text, ...font.body, fontWeight: weight.semibold, textAlign: "center" }}>Search Multica</Text>
            <Text style={{ color: colors.textMuted, ...font.label, textAlign: "center" }}>
              Tickets by key, title, description or comment{hosts.multi ? " on every host that is on" : ""}, plus projects, agents and open pull requests.
            </Text>
          </View>
        )}
      </>
    );
  } else {
    body = (
      <>
        {exact.length > 0 && heading(exact.length === 1 ? "Ticket" : "Tickets with this key")}
        {exact.map(hitView)}
        {local.projects.length > 0 && heading("Projects")}
        {local.projects.map((project) =>
          simpleRow(`p:${project.source}:${project.id}`, <Icon name="Folder" size={iconSize.md} color={colors.textMuted} />, project.title, `${project.issueCount} ${project.issueCount === 1 ? "issue" : "issues"}`, project.source, `Project ${project.title}`, () => {
            remember(text);
            open.project(parseSourceKey(project.source), project.id);
          }),
        )}
        {local.prs.length > 0 && heading("Pull requests")}
        {local.prs.map((match) =>
          simpleRow(
            `pr:${match.source}:${match.row.repo}#${match.row.number}`,
            <Icon name={match.row.isDraft ? "GitPullRequestDraft" : "GitPullRequest"} size={iconSize.md} color={match.row.isDraft ? colors.textMuted : colors.success} />,
            match.row.title,
            `${match.row.repo.split("/").pop()}#${match.row.number}${match.row.branch ? ` · ${match.row.branch}` : ""} · ${match.row.identifier}`,
            match.source,
            `Pull request ${match.row.repo} number ${match.row.number}: ${match.row.title}`,
            () => {
              remember(text);
              open.pr(parseSourceKey(match.source), match.row);
            },
          ),
        )}
        {local.agents.length > 0 && heading("Agents")}
        {local.agents.map((match) =>
          simpleRow(
            `a:${match.source}:${match.agent.id}`,
            <Avatar theme={theme} name={match.agent.name} agent size={18} />,
            match.agent.name,
            match.agent.waiting ? "waiting on you" : match.agent.working ? `working on ${match.agent.activeRuns[0]?.issueIdentifier ?? "a ticket"}` : match.agent.runtimeOnline ? "idle" : "offline",
            match.source,
            `Agent ${match.agent.name}`,
            () => {
              remember(text);
              open.agent(parseSourceKey(match.source), match.agent);
            },
          ),
        )}
        {(rest.length > 0 || ((hostRows.length > 0 || unusable.length > 0) && closed.length === 0)) && heading(exact.length > 0 ? "Other tickets" : "Tickets")}
        {rest.map(hitView)}
        {closed.length > 0 && heading("Closed")}
        {closed.map(hitView)}
        {hostRows}
        {unusable}
        {nothing && (
          <View style={{ alignItems: "center", gap: space[1.5], paddingVertical: space[8], paddingHorizontal: space[6] }}>
            <Text style={{ color: colors.text, ...font.body, fontWeight: weight.semibold, textAlign: "center" }}>{incomplete ? `Nothing matches “${term}” where Search could look` : `Nothing matches “${term}”`}</Text>
            <Text style={{ color: colors.textMuted, ...font.label, textAlign: "center" }}>
              {incomplete ? "Some sources couldn't be searched; see above." : scoped ? "Check the ticket key and the sources above." : "Done and cancelled tickets were searched too."}
            </Text>
          </View>
        )}
      </>
    );
  }

  const searchBox = (
    // minWidth 0 on the box and the input: a browser's input keeps an intrinsic width otherwise, which
    // pushed Clear onto Close in a 320 px sidebar (SWE-2523 review).
    <View style={{ flex: 1, minWidth: 0, flexDirection: "row", alignItems: "center", gap: space[2], paddingHorizontal: space[2.5], borderRadius: radii.lg, borderWidth: 1, borderColor: inputFocused ? colors.focusRing : colors.inputBorder, backgroundColor: colors.surface }}>
      <Icon name="Search" size={iconSize.md} color={colors.textMuted} />
      <TextInput
        ref={input}
        accessibilityLabel="Search Multica"
        placeholder={scoped ? "Ticket key or title" : compact ? "Tickets, projects, agents, PRs" : hosts.multi ? "Search tickets, projects, agents and PRs on every host" : "Search tickets, projects, agents and PRs"}
        placeholderTextColor={colors.textMuted}
        value={text}
        onChangeText={setText}
        autoFocus
        autoCorrect={false}
        autoCapitalize="none"
        returnKeyType="search"
        blurOnSubmit={compact}
        onSubmitEditing={() => {
          if (compact && !keyboard) remember(text);
          else openHighlighted();
        }}
        onKeyPress={onKeyPress}
        onFocus={() => setInputFocused(true)}
        onBlur={() => setInputFocused(false)}
        style={{ flex: 1, flexBasis: 0, minWidth: 0, paddingVertical: compact ? space[3] : space[1.5], color: colors.text, ...(compact ? font.inputCompact : font.body), ...NO_OUTLINE }}
      />
      {anyFetching && term !== null ? <Loading /> : null}
      {text.length > 0 && (
        <TapTarget size={24} label="Clear search" onPress={() => (setText(""), input.current?.focus())}>
          <Icon name="X" size={iconSize.md} color={colors.textMuted} />
        </TapTarget>
      )}
    </View>
  );

  return (
    <KeyboardAwareView style={{ flex: 1, backgroundColor: colors.page }}>
      {/* Wide: the search box is the screen's top row, with the Chat button at its right end. */}
      {compact ? null : (
        <ScreenBar theme={theme} border={false}>
          <View style={{ flex: 1, alignItems: "center" }}>
            <View style={{ width: "100%", maxWidth: WIDE_WIDTH - 2 * pad, flexDirection: "row", alignItems: "center", gap: space[2] }}>
              {searchBox}
            </View>
          </View>
        </ScreenBar>
      )}
      <View style={{ paddingHorizontal: pad, paddingTop: compact ? space[2.5] : 0, paddingBottom: space[2], gap: space[2], borderBottomWidth: 1, borderBottomColor: colors.divider, ...(compact ? {} : { maxWidth: WIDE_WIDTH, width: "100%", alignSelf: "center" as const }) }}>
        {compact ? (
          <View style={{ flexDirection: "row", alignItems: "center", gap: space[2] }}>
            {searchBox}
            {onClose && (scoped ? (
              // The sidebar's Close ends the session, so it says so apart from the field's Clear.
              <Pressable accessibilityRole="button" accessibilityLabel="Close search" onPress={onClose} style={({ pressed }) => ({ flexShrink: 0, minHeight: heights.tap, minWidth: heights.tap, justifyContent: "center", alignItems: "center", paddingHorizontal: space[1], borderRadius: radii.md, backgroundColor: pressed ? colors.pressed : "transparent" })}>
                <Text style={{ ...font.label, color: colors.link }}>Close</Text>
              </Pressable>
            ) : <TapTarget size={44} label="Close search" onPress={onClose}><Icon name="X" size={iconSize.md} color={colors.textMuted} /></TapTarget>)}
          </View>
        ) : null}
        {scoped && (
          <View style={{ flexDirection: "row", alignItems: "center", gap: space[2] }}>
            <Text numberOfLines={1} style={{ ...font.caption, color: colors.textMuted, flex: 1 }}>
              {sources.length ? `Searching ${sourceNames.join(", ")}` : "No source chosen is on"}
            </Text>
            {canChooseSources && (
              <Pressable accessibilityRole="button" accessibilityLabel="Choose search sources" accessibilityState={{ expanded: picking }} aria-expanded={picking} onPress={() => setPicking(!picking)}
                style={{ minHeight: heights.tap, minWidth: heights.tap, alignItems: "center", justifyContent: "center" }}>
                <Text style={{ ...font.label, color: colors.link }}>Sources</Text>
              </Pressable>
            )}
          </View>
        )}
        {scoped && missing.length > 0 && (
          // A chosen source that went away: said, and the scope widened only when asked.
          <View accessibilityLiveRegion="polite" style={{ flexDirection: "row", alignItems: "center", gap: space[2] }}>
            <Icon name="CloudOff" size={iconSize.sm} color={colors.textMuted} />
            <Text style={{ ...font.caption, color: colors.textMuted, flex: 1 }}>
              {missing.map((key) => sourceName(parseSourceKey(key))).join(", ")} {missing.length === 1 ? "is" : "are"} no longer on, so {missing.length === 1 ? "it isn't" : "they aren't"} searched.
            </Text>
            <Pressable accessibilityRole="button" accessibilityLabel="Search every source" onPress={() => setScope(null)} style={{ minHeight: heights.tap, minWidth: heights.tap, alignItems: "center", justifyContent: "center" }}>
              <Text style={{ ...font.label, color: colors.link }}>Search all</Text>
            </Pressable>
          </View>
        )}
        {scoped && !picking && term !== null && showKindChoice(kind, exact.length + rest.length + closed.length, others) && (
          <View accessibilityRole="tablist" style={{ flexDirection: "row", alignItems: "center", gap: space[1] }}>
            {(["all", "tickets"] as const).map((value) => {
              const selected = kind === value;
              const label = value === "all" ? "All" : "Tickets";
              return (
                <Pressable key={value} accessibilityRole="tab" accessibilityLabel={value === "all" ? "Show all results" : "Show tickets only"} accessibilityState={{ selected }} aria-selected={selected} onPress={() => setKind(value)}
                  style={{ minHeight: compact ? heights.tap : heights.button, minWidth: compact ? heights.tap : 0, alignItems: "center", justifyContent: "center" }}>
                  <View style={{ height: heights.button, justifyContent: "center", paddingHorizontal: space[2], borderRadius: radii.md, backgroundColor: selected ? colors.selected : "transparent" }}>
                    <Text style={{ ...font.label, color: selected ? colors.text : colors.textMuted, fontWeight: weight.semibold }}>{label}</Text>
                  </View>
                </Pressable>
              );
            })}
          </View>
        )}
        {/* Closed tickets are always searched (issue #154), so the row only carries the keys. */}
        {(!compact || keyboard) && (
          <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "flex-end", gap: space[1.5] }}>
            <Text style={{ color: colors.textMuted, ...font.caption }}>{compact ? "Enter opens, ↑ ↓ move, Esc clears" : "Open with Enter, move with ↑ ↓"}</Text>
            <KeyHint action="search.next" />
            <KeyHint action="search.previous" />
          </View>
        )}
      </View>
      {picker}
      <ScrollView
        ref={scroll}
        style={{ flex: 1 }}
        contentContainerStyle={{ paddingBottom: Math.max(space[6], fabInset), ...(compact ? {} : { maxWidth: WIDE_WIDTH, width: "100%", alignSelf: "center" as const }) }}
        keyboardShouldPersistTaps="handled"
        keyboardDismissMode={Platform.OS === "ios" ? "interactive" : "on-drag"}
        scrollEventThrottle={100}
        onScroll={(event) => {
          if (restored.current) memory.scrollY = event.nativeEvent.contentOffset.y;
        }}
        onLayout={(event) => (viewport.current = event.nativeEvent.layout.height)}
        onContentSizeChange={(_width, height) => {
          // Back from a result: where the list was, once it is long enough again.
          if (!restored.current && height >= memory.scrollY + viewport.current) {
            restored.current = true;
            scroll.current?.scrollTo({ y: memory.scrollY, animated: false });
          }
        }}
      >
        <HostDownBanner theme={theme} onRetry={() => answers.forEach((query) => void query.refetch())} />
        {body}
      </ScrollView>
    </KeyboardAwareView>
  );
}
