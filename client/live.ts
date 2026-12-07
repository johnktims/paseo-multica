// The one live-update stream per client. Screens call `useLiveUpdates()`; while at least one is
// mounted the client holds a `multica.live` subscription, and each event's topics become
// invalidations in the screens' query clients. When the host can't stream (too old, or the
// subscription is down), `live` is false and screens fall back to polling.
import type { PluginClientContext, PluginSubscriptionHandle } from "@getpaseo/plugin/client";
import { useQueryClient, type QueryClient } from "@tanstack/react-query";
import { useEffect, useSyncExternalStore } from "react";
import { liveSubscription } from "../shared/contracts";
import { keysForTopics, RESYNC_KEYS, type QueryKey } from "./live-topics";

export interface LiveState {
  live: boolean;
  // The watcher's last poll failure, while it lasts.
  error: string | null;
}

const RETRY_FIRST_MS = 5_000;
const RETRY_MAX_MS = 5 * 60_000;
const RELEASE_DELAY_MS = 3_000;

let client: PluginClientContext | null = null;
let handle: PluginSubscriptionHandle | null = null;
let retryTimer: ReturnType<typeof setTimeout> | null = null;
let releaseTimer: ReturnType<typeof setTimeout> | null = null;
let retryMs = RETRY_FIRST_MS;
let wasLive = false;
let state: LiveState = { live: false, error: null };
const queryClients = new Map<QueryClient, number>();
const listeners = new Set<() => void>();

function setState(next: Partial<LiveState>) {
  state = { ...state, ...next };
  for (const listener of listeners) listener();
}

function invalidate(keys: QueryKey[]) {
  for (const queryClient of queryClients.keys()) {
    // A query that is already fetching keeps its request instead of starting another.
    for (const queryKey of keys) void queryClient.invalidateQueries({ queryKey: [...queryKey] }, { cancelRefetch: false });
  }
}

function retryLater() {
  if (retryTimer || queryClients.size === 0) return;
  retryTimer = setTimeout(() => {
    retryTimer = null;
    open();
  }, retryMs);
  retryMs = Math.min(retryMs * 2, RETRY_MAX_MS);
}

function open() {
  if (!client || handle || queryClients.size === 0) return;
  let current: PluginSubscriptionHandle;
  try {
    current = client.subscribe(liveSubscription, {}, (event) => {
      if (event.error !== undefined) setState({ error: event.error });
      if (event.topics.length > 0) invalidate(keysForTopics(event.topics));
    }, {
      onClosed: () => {
        if (handle !== current) return;
        handle = null;
        setState({ live: false });
        retryLater();
      },
    });
  } catch {
    setState({ live: false });
    retryLater();
    return;
  }
  handle = current;
  current.ready.then(
    () => {
      if (handle !== current) return;
      retryMs = RETRY_FIRST_MS;
      if (wasLive) invalidate(RESYNC_KEYS);
      wasLive = true;
      setState({ live: true });
    },
    () => {
      if (handle !== current) return;
      handle = null;
      setState({ live: false });
      retryLater();
    },
  );
}

function close() {
  if (retryTimer) clearTimeout(retryTimer);
  retryTimer = null;
  const current = handle;
  handle = null;
  current?.();
  wasLive = false;
  retryMs = RETRY_FIRST_MS;
  setState({ live: false, error: null });
}

function mount(queryClient: QueryClient): () => void {
  if (releaseTimer) clearTimeout(releaseTimer);
  releaseTimer = null;
  queryClients.set(queryClient, (queryClients.get(queryClient) ?? 0) + 1);
  open();
  return () => {
    const count = (queryClients.get(queryClient) ?? 1) - 1;
    if (count > 0) queryClients.set(queryClient, count);
    else queryClients.delete(queryClient);
    if (queryClients.size > 0) return;
    // Navigating between screens unmounts one before mounting the next; keep the stream meanwhile.
    releaseTimer = setTimeout(() => {
      releaseTimer = null;
      if (queryClients.size === 0) close();
    }, RELEASE_DELAY_MS);
  };
}

// Called once from the client entry. Returns the cleanup.
export function connectLive(context: PluginClientContext): () => void {
  client = context;
  open();
  return () => {
    if (releaseTimer) clearTimeout(releaseTimer);
    releaseTimer = null;
    close();
    client = null;
  };
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function useLiveUpdates(): LiveState {
  const queryClient = useQueryClient();
  useEffect(() => mount(queryClient), [queryClient]);
  return useSyncExternalStore(subscribe, () => state);
}
