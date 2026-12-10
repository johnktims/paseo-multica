// Live updates: one `multica.live` subscription per host that a mounted screen shows. Screens call
// `useLiveUpdates()` for their own source, or `useLiveSources()` for every source of a merged list;
// while at least one screen holds a host, the client keeps that host's subscription, and each
// event's topics become invalidations of that host's query keys. When a host can't stream (too old,
// unreachable, or the subscription is down), its `live` is false and screens poll it instead.
import type { PluginSubscriptionHandle } from "@getpaseo/plugin/client";
import { useQueryClient, type QueryClient } from "@tanstack/react-query";
import { useEffect, useSyncExternalStore } from "react";
import { liveSubscription } from "../shared/contracts";
import { subscribeLinks, transportFor } from "./host-links";
import { keysForTopics, readyState, resyncKeys, type QueryKey } from "./live-topics";
import { sourceKey, useSource, type Source } from "./source";

export interface LiveState {
  live: boolean;
  // The watcher's last poll failure, while it lasts.
  error: string | null;
  // The host gets Multica's events as they happen (issue #134), so screens needn't poll for
  // what the events cover (comments, chat replies). False on older hosts.
  stream: boolean;
}

const RETRY_FIRST_MS = 5_000;
const RETRY_MAX_MS = 5 * 60_000;
const RELEASE_DELAY_MS = 3_000;
const OFF: LiveState = { live: false, error: null, stream: false };

interface Stream {
  source: Source;
  handle: PluginSubscriptionHandle | null;
  retryTimer: ReturnType<typeof setTimeout> | null;
  releaseTimer: ReturnType<typeof setTimeout> | null;
  retryMs: number;
  wasLive: boolean;
  state: LiveState;
  queryClients: Map<QueryClient, number>;
}

let running = false;
const streams = new Map<string, Stream>();
const listeners = new Set<() => void>();
let version = 0;

function notify() {
  version += 1;
  for (const listener of listeners) listener();
}

function setState(stream: Stream, next: Partial<LiveState>) {
  stream.state = { ...stream.state, ...next };
  notify();
}

function invalidate(stream: Stream, keys: QueryKey[]) {
  for (const queryClient of stream.queryClients.keys()) {
    for (const queryKey of keys) {
      // A query that is already fetching keeps its request instead of starting another, but that
      // request may have been answered before the change: it is asked once more when it ends.
      for (const query of queryClient.getQueryCache().findAll({ queryKey: [...queryKey] })) {
        if (query.state.fetchStatus === "fetching") again(queryClient, query.queryKey, query.queryHash);
      }
      void queryClient.invalidateQueries({ queryKey: [...queryKey] }, { cancelRefetch: false });
    }
  }
}

// Queries to fetch once more when their request in flight ends, by query hash.
const trailing = new Map<string, () => void>();

function again(queryClient: QueryClient, queryKey: readonly unknown[], hash: string) {
  if (trailing.has(hash)) return;
  const stop = queryClient.getQueryCache().subscribe((event) => {
    if (event.query.queryHash !== hash) return;
    if (event.type !== "removed" && event.query.state.fetchStatus === "fetching") return;
    stop();
    trailing.delete(hash);
    if (event.type === "removed") return;
    void queryClient.invalidateQueries({ queryKey: [...queryKey], exact: true }, { cancelRefetch: false });
  });
  trailing.set(hash, stop);
}

function retryLater(stream: Stream) {
  if (stream.retryTimer || stream.queryClients.size === 0) return;
  stream.retryTimer = setTimeout(() => {
    stream.retryTimer = null;
    open(stream);
  }, stream.retryMs);
  stream.retryMs = Math.min(stream.retryMs * 2, RETRY_MAX_MS);
}

function open(stream: Stream) {
  if (!running || stream.handle || stream.queryClients.size === 0) return;
  // Not reachable yet: the link registry calls back when the host's installation registers.
  const transport = transportFor(stream.source.hostId);
  if (!transport) return;
  const key = sourceKey(stream.source);
  let current: PluginSubscriptionHandle;
  let errorSinceOpen = false;
  try {
    const input = stream.source.connection ? { connection: stream.source.connection } : {};
    current = transport.subscribe(liveSubscription, input, (event) => {
      if (event.error !== undefined) {
        errorSinceOpen = true;
        setState(stream, { error: event.error });
      }
      if (event.stream !== undefined && event.stream !== stream.state.stream) setState(stream, { stream: event.stream });
      if (event.topics.length > 0) invalidate(stream, keysForTopics(event.topics, key));
    }, {
      onClosed: () => {
        if (stream.handle !== current) return;
        stream.handle = null;
        setState(stream, { live: false, stream: false });
        retryLater(stream);
      },
    });
  } catch {
    setState(stream, { live: false });
    retryLater(stream);
    return;
  }
  stream.handle = current;
  current.ready.then(
    () => {
      if (stream.handle !== current) return;
      stream.retryMs = RETRY_FIRST_MS;
      if (stream.wasLive) invalidate(stream, resyncKeys(key));
      stream.wasLive = true;
      setState(stream, readyState(stream.state, errorSinceOpen));
    },
    () => {
      if (stream.handle !== current) return;
      stream.handle = null;
      setState(stream, { live: false });
      retryLater(stream);
    },
  );
}

function close(stream: Stream) {
  if (stream.retryTimer) clearTimeout(stream.retryTimer);
  stream.retryTimer = null;
  const current = stream.handle;
  stream.handle = null;
  current?.();
  stream.wasLive = false;
  stream.retryMs = RETRY_FIRST_MS;
  setState(stream, OFF);
}

function streamFor(source: Source): Stream {
  const key = sourceKey(source);
  let stream = streams.get(key);
  if (!stream) {
    stream = { source, handle: null, retryTimer: null, releaseTimer: null, retryMs: RETRY_FIRST_MS, wasLive: false, state: OFF, queryClients: new Map() };
    streams.set(key, stream);
  }
  return stream;
}

function mount(source: Source, queryClient: QueryClient): () => void {
  const stream = streamFor(source);
  if (stream.releaseTimer) clearTimeout(stream.releaseTimer);
  stream.releaseTimer = null;
  stream.queryClients.set(queryClient, (stream.queryClients.get(queryClient) ?? 0) + 1);
  open(stream);
  return () => {
    const count = (stream.queryClients.get(queryClient) ?? 1) - 1;
    if (count > 0) stream.queryClients.set(queryClient, count);
    else stream.queryClients.delete(queryClient);
    if (stream.queryClients.size > 0) return;
    // Navigating between screens unmounts one before mounting the next; keep the stream meanwhile.
    stream.releaseTimer = setTimeout(() => {
      stream.releaseTimer = null;
      if (stream.queryClients.size === 0) close(stream);
    }, RELEASE_DELAY_MS);
  };
}

// Called once from the client entry. Returns the cleanup.
export function connectLive(): () => void {
  running = true;
  // A host whose installation registers (or comes back) gets its stream opened.
  const stopLinks = subscribeLinks(() => {
    for (const stream of streams.values()) {
      if (!transportFor(stream.source.hostId) && stream.handle) {
        const current = stream.handle;
        stream.handle = null;
        current();
        setState(stream, { live: false });
      }
      open(stream);
    }
  });
  for (const stream of streams.values()) open(stream);
  return () => {
    stopLinks();
    running = false;
    for (const stream of streams.values()) {
      if (stream.releaseTimer) clearTimeout(stream.releaseTimer);
      stream.releaseTimer = null;
      close(stream);
    }
  };
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function liveStateOf(source: Source): LiveState {
  return streams.get(sourceKey(source))?.state ?? OFF;
}

export function useLiveUpdates(): LiveState {
  const source = useSource();
  const queryClient = useQueryClient();
  useEffect(() => mount(source, queryClient), [sourceKey(source), queryClient]);
  return useSyncExternalStore(subscribe, () => liveStateOf(source));
}

// Every source of a merged list. Re-render on any stream change; read each with liveStateOf.
export function useLiveSources(sources: readonly Source[]): number {
  const queryClient = useQueryClient();
  const keys = sources.map(sourceKey).join("\n");
  useEffect(() => {
    const releases = sources.map((source) => mount(source, queryClient));
    return () => releases.forEach((release) => release());
  }, [keys, queryClient]);
  return useSyncExternalStore(subscribe, () => version);
}
