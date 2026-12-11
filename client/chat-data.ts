// Chat's data (issue #100): one chat list per shown host, merged; one chat with its messages; the
// panel's place on this device. Live updates refresh them ("chats", "chat:<id>"); an open chat also
// polls while the agent's turn or one of your messages is in flight, since a reply lands without
// any other change the watcher would see sooner.
import { useQueries, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useRef } from "react";
import { chatReadRpc, chatsRpc, CHAT_PANEL_DEFAULTS, type ChatPanelPrefs } from "../shared/contracts";
import { useHostWaves } from "./host-waves";
import { mergeChats, unreadTotal, type ChatRow } from "./chat-model";
import { liveStateOf, useLiveSources, useLiveUpdates } from "./live";
import { callOn, keyFor, sourceKey, useKey, useRpc, useSource, type Source } from "./source";
import { useChatLoader } from "./issues-query";
import { updateViewSettings, useViewSettings } from "./view-prefs";

// While the agent works on a reply (or a message of yours is on its way), the open chat looks every
// this often; the fake's agent answers in about 4 s, so a reply shows within 2 s of landing.
export const REPLYING_POLL_MS = 2_000;
// Otherwise it looks every 3 s while it is open, so a message typed in Multica's own app shows within
// a few seconds (live updates alone arrive every 10 s; issue #120).
export const OPEN_CHAT_POLL_MS = 3_000;
const LIST_POLL_MS = 30_000;
// While Multica's events reach the host (issue #134) a reply or a message from elsewhere arrives as
// a live update at once; these only back that up.
export const STREAM_REPLYING_POLL_MS = 15_000;
export const STREAM_OPEN_CHAT_POLL_MS = 60_000;
// The chat list while it is on screen: a chat started, read or archived in Multica's app shows soon.
export const OPEN_LIST_POLL_MS = 4_000;

export const chatsKey = (source: Source, archived = false) => keyFor(source, "chats", archived ? "archived" : "active");

export interface ChatLists {
  rows: ChatRow[];
  // Hosts whose connection has chats, once they answered.
  supported: Source[];
  // Why the hosts that answered without chats have none (a Paseo too old for local chats).
  reasons: string[];
  // True until every host answered once.
  loading: boolean;
  errors: { hostId: string; message: string }[];
  unread: number;
  refetch(): Promise<unknown>;
}

// `watching`: this list is on screen, so it looks every few seconds instead of waiting for live updates.
export function useChatLists(sources: readonly Source[], archived = false, watching = false): ChatLists {
  useLiveSources(sources);
  const queries = useQueries({
    queries: sources.map((source) => ({
      queryKey: chatsKey(source, archived),
      queryFn: () => callOn(source, chatsRpc, archived ? { archived: true } : {}),
      refetchInterval: liveStateOf(source).stream ? (false as const) : watching ? OPEN_LIST_POLL_MS : liveStateOf(source).live ? (false as const) : LIST_POLL_MS,
      staleTime: 5_000,
    })),
  });
  const answered = sources.map((source, index) => ({ source, data: queries[index]?.data }));
  // A host that answers after another is shown below its chats, not among them (client/host-waves.ts).
  const waves = useHostWaves(sources.map((source) => `${archived}:${sourceKey(source)}`), queries.map((query) => query.data !== undefined || Boolean(query.error)));
  const lists = answered.flatMap(({ source, data }, index) => (data?.supported ? [{ hostId: source.hostId, connection: source.connection, wave: waves[index], chats: data.chats }] : []));
  return {
    rows: mergeChats(lists),
    supported: answered.filter((entry) => entry.data?.supported).map((entry) => entry.source),
    reasons: [...new Set(answered.flatMap((entry) => (entry.data && !entry.data.supported && entry.data.reason ? [entry.data.reason] : [])))],
    loading: queries.some((query) => query.data === undefined && !query.error),
    // A host whose plugin predates chats answers with an unknown-RPC error: it has none to show.
    errors: queries.flatMap((query, index) => (query.error && !olderHost(query.error.message) ? [{ hostId: sources[index]!.hostId, message: query.error.message }] : [])),
    unread: unreadTotal(lists),
    refetch: () => Promise.all(queries.map((query) => query.refetch())),
  };
}

function olderHost(message: string): boolean {
  return /multica\.chats/.test(message) && /unknown|not found|no handler|not registered/i.test(message);
}

// The navigation's count: unread chat replies over the shown hosts, and whether any of them has chats
// at all (no entry otherwise). The same queries as the list, so the two agree.
export function useChatCount(sources: readonly Source[]): { unread: number; available: boolean } {
  const lists = useChatLists(sources);
  return { unread: lists.unread, available: lists.supported.length > 0 || lists.loading };
}

// One chat, within its source's provider. `busy`: one of your messages to it is still in the outbox.
export function useChat(chatId: string, busy: boolean) {
  const qk = useKey();
  const getChat = useChatLoader();
  const { stream } = useLiveUpdates();
  const query = useQuery({
    queryKey: qk("chat", chatId),
    queryFn: () => getChat({ chatId }),
    refetchInterval: (current) => {
      const replying = Boolean(current.state.data?.turn || busy);
      if (stream) return replying ? STREAM_REPLYING_POLL_MS : STREAM_OPEN_CHAT_POLL_MS;
      return replying ? REPLYING_POLL_MS : OPEN_CHAT_POLL_MS;
    },
  });
  return query;
}

// Marks the chat read while it is on screen: when it opens and whenever a reply arrives meanwhile.
export function useMarkRead(chatId: string, unread: number | undefined) {
  const source = useSource();
  const read = useRpc(chatReadRpc);
  const queryClient = useQueryClient();
  const sent = useRef<string | null>(null);
  useEffect(() => {
    // Read: the next reply, even one that makes the count 1 again, is marked too.
    if (!unread) return void (sent.current = null);
    const marker = `${chatId}:${unread}`;
    if (sent.current === marker) return;
    sent.current = marker;
    // The badge drops at once; the server's list settles it.
    for (const archived of [false, true]) {
      queryClient.setQueryData(chatsKey(source, archived), (current: { supported: boolean; reason: string | null; chats: { id: string; unread: number }[] } | undefined) =>
        current ? { ...current, chats: current.chats.map((chat) => (chat.id === chatId ? { ...chat, unread: 0 } : chat)) } : current,
      );
    }
    void read({ chatId })
      .catch(() => (sent.current = null))
      .finally(() => void queryClient.invalidateQueries({ queryKey: keyFor(source, "chats") }));
  }, [chatId, unread, sourceKey(source)]);
}

// --- The panel's place on this device -------------------------------------------------------------

export function useChatPrefs(): ChatPanelPrefs {
  return useViewSettings().settings.chat ?? CHAT_PANEL_DEFAULTS;
}

export function updateChatPrefs(change: Partial<ChatPanelPrefs>) {
  updateViewSettings((current) => ({ ...current, chat: { ...(current.chat ?? CHAT_PANEL_DEFAULTS), ...change } }));
}
