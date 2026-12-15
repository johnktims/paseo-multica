// Pull requests and tickets named in a text body open in the plugin (issue #126).
//
// Paseo's Markdown takes only the text, and Paseo routes no link to a plugin screen (see links.ts),
// so the body stays exactly as written (its links still open the browser) and a compact row of chips
// under it names what was recognised: "lumen-demo/checkout-web#101" in its state's colour when the
// plugin has it loaded, "LUM-12 · Retry timeouts" when the ticket's title is. A chip opens the plugin's
// pull request or ticket screen on the host and connection the text came from, pushed as a screen of
// its own, so Back comes back to the text where you left it. A long press opens the link in the
// browser instead. "Open pull requests and tickets in Multica" (Settings → Navigation) turns the
// chips off.
import type { PluginTheme } from "@getpaseo/plugin";
import { openExternalUrl, useSettings, type PluginOpenScreenInput } from "@getpaseo/plugin/client";
import { Icon, Markdown, useToast } from "@getpaseo/plugin/client/ui";
import { useQuery, useQueryClient, type QueryClient } from "@tanstack/react-query";
import { createContext, memo, useContext, useMemo, useState, type ReactNode } from "react";
import { Pressable, Text, View } from "react-native";
import { CHAT_PANEL_DEFAULTS, linkScopeRpc, navSettings, searchRpc, type Attachment, type PrSummary } from "../shared/contracts";
import { FilePreview } from "./file-preview";
import { splitBody } from "./attachments";
import { useIsLocal } from "./local";
import { ChatHostContext } from "./chat-panel";
import { rememberChat } from "./chat-dock-model";
import { updateViewSettings } from "./view-prefs";
import { ticketWebUrl } from "../shared/web-links";
import { findReferences, referenceId, referenceLabel, type LinkScope, type PrReference, type Reference, type TicketReference } from "./links";
import { useOpenOn } from "./open-on";
import { paletteOf } from "./palette";
import { RenderBoundary, SafeText } from "./safe-render";
import { prStateLabel } from "./ticket-prs";
import { ISSUES_LIST, LIST_PARAM } from "./screen-title";
import { callOn, keyFor, sourceKey, sourceParams, useOptionalSource, type Source } from "./source";
import { StatusIcon } from "./status-icon";
import { font, heights, iconSize, radii, space, weight } from "./tokens";

// What a screen hands its bodies so a chip can open a screen: its openScreen, its host and layout.
// Set by ScreenRoot for every screen; without it (the sidebar view) bodies get no chips.
export interface LinkOpen {
  openScreen(input: PluginOpenScreenInput): void;
  screenHost: string;
  compact: boolean;
}

const LinkOpenContext = createContext<LinkOpen | null>(null);

export function LinkOpenProvider({ value, children }: { value: LinkOpen | null; children: ReactNode }) {
  return <LinkOpenContext.Provider value={value}>{children}</LinkOpenContext.Provider>;
}

const NO_SCOPE: LinkScope = { appUrl: null, workspaceSlug: null, prefixes: [] };
const SCOPE_STALE_MS = 10 * 60_000;

// The source's link scope (its app URL and key prefixes), asked once per connection and kept. A host
// whose plugin predates it answers with an error: then only pull requests are recognised.
export function useLinkScope(source: Source | null): LinkScope {
  const scope = useQuery({
    queryKey: source ? keyFor(source, "link-scope") : ["multica", "none", "link-scope"],
    queryFn: () => callOn(source!, linkScopeRpc, {}),
    enabled: Boolean(source),
    staleTime: SCOPE_STALE_MS,
    gcTime: SCOPE_STALE_MS,
    retry: false,
  });
  return scope.data ?? NO_SCOPE;
}

export function useOpenLinksInPlugin(): boolean {
  const settings = useSettings(navSettings);
  return settings.status === "ready" ? settings.values.openLinksInPlugin : true;
}

// Paseo's Markdown, with the chips for what it names under it. Drawn again only when the text or
// the theme changes: Paseo's Markdown parses the text each time it draws.
type BodyProps = { theme: PluginTheme; children: string; files?: Attachment[]; plain?: boolean };

function MarkdownText({ theme, children }: BodyProps) {
  return <SafeText theme={theme} text={children}><Markdown>{children}</Markdown></SafeText>;
}

function FileBody({ theme, children, files }: BodyProps) {
  const source = useOptionalSource();
  const local = useIsLocal();
  const scope = useLinkScope(local ? null : source);
  // A local connection has no Multica links, but its messages' images (SWE-1658) still show.
  if (!source || (local && !files?.length)) return <MarkdownText theme={theme}>{children}</MarkdownText>;
  const { parts, row } = splitBody(children, files);
  return <View style={{ gap: space[2] }}>
    {parts.map((part, index) => typeof part === "string"
      ? part.trim() ? <MarkdownText theme={theme} key={index}>{part}</MarkdownText> : null
      : <FilePreview key={index + ":" + part.id} theme={theme} file={part} appUrl={scope.appUrl} />)}
    {row.length ? <View style={{ flexDirection: "row", flexWrap: "wrap", gap: space[2] }}>
      {row.map(file => <FilePreview key={file.id} theme={theme} file={file} appUrl={scope.appUrl} />)}
    </View> : null}
  </View>;
}

export const LinkedMarkdown = memo(function LinkedMarkdown({ theme, children, files, plain }: BodyProps) {
  const Body = !plain && (files?.length || /!(?:file)?\[/.test(children)) ? FileBody : MarkdownText;
  return (
    <>
      <Body theme={theme} files={files}>{children}</Body>
      {/* The chips are an extra: if reading the text's links fails, the text still shows. */}
      <RenderBoundary resetKey={children} fallback={null}>
        <LinkChips theme={theme} text={children} />
      </RenderBoundary>
    </>
  );
});

export function LinkChips({ theme, text }: { theme: PluginTheme; text: string }) {
  const open = useContext(LinkOpenContext);
  const source = useOptionalSource();
  const enabled = useOpenLinksInPlugin();
  const scope = useLinkScope(enabled && open ? source : null);
  const cache = useQueryClient();
  const refs = useMemo(() => (enabled && open && source ? findReferences(text, scope) : []), [enabled, open, source, text, scope]);
  if (!refs.length || !open || !source) return null;
  // A ticket named by its URL's id and by its key is one ticket, once the plugin knows both.
  const seen = new Set<string>();
  const chips = refs.flatMap((ref) => {
    const known = lookUp(cache, source, ref);
    const ids = ref.kind === "ticket" ? [known.issueId, known.identifier ?? ref.key].filter((id): id is string => Boolean(id)) : [referenceId(ref)];
    if (ids.some((id) => seen.has(id))) return [];
    for (const id of ids) seen.add(id);
    return [{ ref, known }];
  });
  return (
    <View accessibilityLabel="Links in this text" style={{ flexDirection: "row", flexWrap: "wrap", gap: open.compact ? space[2] : space[1.5], marginTop: space[1] }}>
      {chips.map(({ ref, known }) => (
        <Chip key={referenceId(ref)} theme={theme} reference={ref} known={known} source={source} scope={scope} open={open} />
      ))}
    </View>
  );
}

// What the plugin already has loaded about a reference, found in the source's query cache: a pull
// request's summary (a ticket's PRs, the PR list), a ticket's title and status (the board, search,
// the inbox, an open ticket). Nothing is fetched for it.
interface Known {
  title: string | null;
  identifier: string | null;
  issueId: string | null;
  statusCategory: string | null;
  pr: PrSummary | null;
  // A chat's agent (its title is `title`).
  agentName: string | null;
}

// Every record a query's data holds that a chip could name, by what names it, built once per data
// object (a query's data is replaced, never changed in place, so the index stays right for it). The
// first record found walking the data (depth first, at most four levels, as before) wins.
const indexes = new WeakMap<object, Map<string, Record<string, unknown>>>();
const INDEX_BUDGET = 50_000;

function indexOf(data: object): Map<string, Record<string, unknown>> {
  const known = indexes.get(data);
  if (known) return known;
  const index = new Map<string, Record<string, unknown>>();
  const add = (key: string, record: Record<string, unknown>) => {
    if (!index.has(key)) index.set(key, record);
  };
  let budget = INDEX_BUDGET;
  const walk = (value: unknown, depth: number) => {
    if (budget-- <= 0 || depth > 4 || value === null || typeof value !== "object") return;
    if (Array.isArray(value)) {
      for (const item of value) walk(item, depth + 1);
      return;
    }
    const record = value as Record<string, unknown>;
    if (typeof record.repo === "string" && typeof record.number === "number" && typeof record.state === "string") add(`pr:${record.repo.toLowerCase()}#${record.number}`, record);
    if (typeof record.id === "string" && typeof record.agentName === "string") add(`chat:${record.id}`, record);
    if (typeof record.title === "string") {
      if (typeof record.identifier === "string") add(`key:${record.identifier}`, record);
      if (typeof record.id === "string" && typeof record.identifier === "string") add(`id:${record.id}`, record);
    }
    for (const child of Object.values(record)) if (child !== null && typeof child === "object") walk(child, depth + 1);
  };
  walk(data, 0);
  indexes.set(data, index);
  return index;
}

function lookUp(cache: QueryClient, source: Source, ref: Reference): Known {
  const known: Known = { title: null, identifier: ref.kind === "ticket" ? ref.key : null, issueId: ref.kind === "ticket" ? ref.issueId : null, statusCategory: null, pr: null, agentName: null };
  const key = ref.kind === "pr" ? `pr:${`${ref.owner}/${ref.repo}`.toLowerCase()}#${ref.number}` : ref.kind === "chat" ? `chat:${ref.chatId}` : ref.key ? `key:${ref.key}` : `id:${ref.issueId}`;
  let found: Record<string, unknown> | null = null;
  for (const [, data] of cache.getQueriesData({ queryKey: ["multica", sourceKey(source)] })) {
    if (data === null || typeof data !== "object") continue;
    found = indexOf(data).get(key) ?? null;
    if (found) break;
  }
  const hit = found as Record<string, unknown> | null;
  if (!hit) return known;
  if (ref.kind === "pr") return { ...known, pr: hit as unknown as PrSummary, title: typeof hit.title === "string" ? hit.title : null };
  if (ref.kind === "chat") return { ...known, title: typeof hit.title === "string" && hit.title ? hit.title : null, agentName: hit.agentName as string };
  const status = typeof hit.statusCategory === "string" ? hit.statusCategory : typeof hit.status_category === "string" ? hit.status_category : null;
  return { title: hit.title as string, identifier: typeof hit.identifier === "string" ? hit.identifier : known.identifier, issueId: typeof hit.id === "string" ? hit.id : known.issueId, statusCategory: status, pr: null, agentName: null };
}

function Chip({ theme, reference, known, source, scope, open }: { theme: PluginTheme; reference: Reference; known: Known; source: Source; scope: LinkScope; open: LinkOpen }) {
  const colors = paletteOf(theme);
  const toast = useToast();
  const openOn = useOpenOn(open.openScreen, open.screenHost);
  const [busy, setBusy] = useState(false);
  const label = reference.kind === "ticket" && known.identifier ? known.identifier : referenceLabel(reference);
  const chatHost = useContext(ChatHostContext);
  const webUrl = reference.kind === "ticket" ? (reference.url ?? ticketWebUrl(scope, reference.key ?? reference.issueId)) : reference.url;

  // A chat opens in the chat panel (wide) or sheet (phone) of this screen, on that conversation; a
  // screen without one, or a host whose chats aren't shown, opens Multica's page instead.
  const openChat = (chatId: string) => {
    if (!chatHost?.available) return void openExternalUrl(webUrl!);
    const place = { source: sourceKey(source), chatId };
    updateViewSettings((current) => ({ ...current, chat: rememberChat(current.chat ?? CHAT_PANEL_DEFAULTS, place, null) }));
    chatHost.openChat();
  };

  const openPr = (ref: PrReference) =>
    openOn(source.hostId, { screenId: "pr", params: { repo: `${ref.owner}/${ref.repo}`, number: String(ref.number), ...sourceParams(source), ...(ref.tab ? { tab: ref.tab } : {}), ...(ref.anchor ? { anchor: ref.anchor } : {}) } });
  const comment: Record<string, string> = reference.kind === "ticket" && reference.commentId ? { comment: reference.commentId } : {};
  const openTicket = (issueId: string, identifier: string | null) =>
    openOn(source.hostId, { screenId: "issue", params: { issueId, scope: "all", ...sourceParams(source), ...(identifier ? { identifier } : {}), ...comment, ...(open.compact ? { [LIST_PARAM]: ISSUES_LIST } : {}) } });

  // A key is looked up on the text's own connection; a key it doesn't have opens the browser when
  // the text gave a link, else says so.
  const resolveTicket = async (ref: TicketReference) => {
    if (known.issueId) return openTicket(known.issueId, known.identifier);
    if (!ref.key) return;
    setBusy(true);
    try {
      const hits = await callOn(source, searchRpc, { query: ref.key, includeClosed: true, limit: 5 });
      const hit = hits.find((item) => item.identifier.toUpperCase() === ref.key);
      if (hit) return openTicket(hit.id, hit.identifier);
      if (ref.url) return void openExternalUrl(ref.url);
      toast.show(`${ref.key}: not found on this host`);
    } catch (error) {
      toast.error(`Couldn't open ${ref.key}: ${error instanceof Error ? error.message : String(error)}`);
    } finally {
      setBusy(false);
    }
  };

  const press = () => (reference.kind === "pr" ? openPr(reference) : reference.kind === "chat" ? openChat(reference.chatId) : void resolveTicket(reference));
  const prTone = known.pr ? prStateLabel(known.pr) : null;
  const toneColor = prTone ? { open: colors.success, draft: colors.textMuted, merged: colors.merged, closed: colors.danger, unknown: colors.textMuted }[prTone.tone] : colors.textMuted;
  const kind = reference.kind === "pr" ? `pull request ${reference.owner}/${reference.repo} number ${reference.number}` : reference.kind === "chat" ? `chat ${known.title ?? (known.agentName ? `with ${known.agentName}` : "link")}` : `ticket ${known.identifier ?? known.title ?? "link"}`;
  return (
    <Pressable
      accessibilityRole="link"
      accessibilityLabel={`Open ${kind} in Multica`}
      accessibilityHint={webUrl ? "Long press to open it in the browser" : undefined}
      accessibilityState={{ busy }}
      disabled={busy}
      onPress={press}
      onLongPress={webUrl ? () => void openExternalUrl(webUrl) : undefined}
      // A phone chip is 28 high: the slop makes it a 44 pt target on native (the web hit-tests the box).
      hitSlop={open.compact ? { top: (heights.tap - heights.button) / 2, bottom: (heights.tap - heights.button) / 2 } : undefined}
      style={({ pressed }) => ({
        flexDirection: "row",
        alignItems: "center",
        gap: space[1],
        maxWidth: "100%",
        minHeight: open.compact ? heights.button : heights.chip,
        paddingHorizontal: space[2],
        borderRadius: radii.md,
        borderWidth: 1,
        borderColor: colors.border,
        backgroundColor: pressed ? colors.pressed : colors.surface,
        opacity: busy ? 0.6 : 1,
      })}
    >
      {reference.kind === "pr" ? (
        <Icon name="GitPullRequest" size={iconSize.xs} color={toneColor} />
      ) : reference.kind === "chat" ? (
        <Icon name="MessageCircle" size={iconSize.xs} color={colors.textMuted} />
      ) : known.statusCategory ? (
        <StatusIcon theme={theme} category={known.statusCategory} size={iconSize.xs} />
      ) : (
        <Icon name="ClipboardList" size={iconSize.xs} color={colors.textMuted} />
      )}
      <Text numberOfLines={1} style={{ flexShrink: 1, color: colors.link, ...font.caption, fontWeight: weight.medium }}>
        {label}
        {prTone ? <Text style={{ color: toneColor, fontWeight: weight.regular }}>{` · ${prTone.label}`}</Text> : null}
        {known.title && reference.kind !== "pr" ? <Text style={{ color: colors.textMuted, fontWeight: weight.regular }}>{` · ${known.title}`}</Text> : null}
        {reference.kind === "chat" && known.agentName ? <Text style={{ color: colors.textMuted, fontWeight: weight.regular }}>{` with ${known.agentName}`}</Text> : null}
      </Text>
    </Pressable>
  );
}
