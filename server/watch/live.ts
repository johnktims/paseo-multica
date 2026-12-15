import type { PluginServerContext } from "@getpaseo/plugin/server";
import type { Connection } from "../../shared/contracts.ts";
import { liveSubscription } from "../../shared/contracts.ts";
import { runMultica } from "../cli.ts";
import { jsonBytes, perfEnabled, perfSpan } from "../perf.ts";
import { isLocalConnection } from "../../shared/contracts.ts";
import { connectionKey, withConnection } from "../connection.ts";
import { localPaseo, NO_LOCAL_API } from "../paseo-api.ts";
import { watchLocal } from "./local-live.ts";
import type { Connections } from "../connections.ts";
import { diffTopics } from "./diff.ts";
import { listen, onSubscriberCount, send, subscriberCount } from "./hub.ts";
import { pollSnapshot, refreshParts, STREAM_CHAT_BACKSTOP_MS, type WatchSnapshot } from "./snapshot.ts";
import { streamCredentials } from "../api.ts";
import { StreamApplier } from "./stream-apply.ts";
import { streamUrl } from "./stream-events.ts";
import { MulticaStream, type StreamOptions } from "./stream.ts";
import { Watcher, type WatcherOptions } from "./watcher.ts";

// What a hook knows about the poll's connection: which one, and how many the host has (a push
// names the connection only when there is more than one).
export interface HookSource {
  connection: Connection;
  connectionCount: number;
}

export type SnapshotHook = (previous: WatchSnapshot | null, next: WatchSnapshot, source: HookSource) => void | Promise<void>;

// Tuning for the tests and the harness: the watchers' paces, the stream's timers and socket.
export interface LiveOptions {
  watcher?: Pick<WatcherOptions<WatchSnapshot>, "fastMs" | "slowMs" | "streamFastMs" | "streamSlowMs">;
  stream?: Omit<StreamOptions, "target" | "onFrame" | "onState">;
  // False: poll only, as before issue #134 (also PASEO_MULTICA_STREAM=0).
  streaming?: boolean;
}

interface Live {
  watcher: Watcher<WatchSnapshot>;
  stream: MulticaStream | null;
  applier: StreamApplier | null;
}

// Starts the watchers and serves `multica.live`. Every connection set up on the host has a watcher
// that always runs (every 60 s while nobody watches it, every 10 s while someone does) and feeds the
// hooks (phone push), and a connection to Multica's event stream (issue #134): while the stream is
// up, its events reach the clients at once and the poll only checks every 60 s (120 s with nobody
// watching); when it drops, the 10 s poll is back straight away. Watchers follow the connections
// setting: a new connection starts one, and a removed or edited one stops its old one. Returns the
// cleanup for the plugin entry.
export function startLive(server: PluginServerContext, all: Connections, hooks: SnapshotHook[] = [], options: LiveOptions = {}): () => void {
  const lives = new Map<string, Live>();
  // The connections from the setting, by key; their watchers stay up with no subscriber.
  let configured = new Map<string, Connection>();
  let stopped = false;
  const streaming = options.streaming ?? process.env.PASEO_MULTICA_STREAM !== "0";

  function stopLive(live: Live) {
    live.watcher.stop();
    live.stream?.stop();
    live.applier?.stop();
  }

  function watcherFor(connection: Connection): Watcher<WatchSnapshot> {
    const key = connectionKey(connection);
    const existing = lives.get(key);
    if (existing) return existing.watcher;
    const which = configured.size > 1 ? ` (${connection.label})` : "";
    const watcher: Watcher<WatchSnapshot> = new Watcher<WatchSnapshot>({
      ...options.watcher,
      poll: (previous) => withConnection(connection, () => perfSpan("watcher tick", () => pollSnapshot(runMultica, previous, Date.now(), undefined, watcher.isStreaming ? STREAM_CHAT_BACKSTOP_MS : undefined))),
      async onSnapshot(previous, next) {
        const topics = diffTopics(previous, next);
        if (topics.length > 0) send(key, { topics });
        // A connection that was removed meanwhile pushes nothing more.
        if (!configured.has(key)) return;
        for (const hook of hooks) {
          try {
            await withConnection(connection, () => hook(previous, next, { connection, connectionCount: configured.size }));
          } catch (error) {
            console.error(`[multica] watcher hook failed${which}`, error);
          }
        }
      },
      onError(message) {
        if (message) console.error(`[multica] watcher poll failed${which}: ${message}`);
        else console.log(`[multica] watcher recovered${which}`);
        send(key, { topics: [], error: message });
      },
    });
    const live: Live = { watcher, stream: null, applier: null };
    if (streaming) {
      const applier = new StreamApplier({
        key,
        within: (run) => withConnection(connection, run),
        refresh: (parts) => watcher.refresh((previous) => withConnection(connection, () => perfSpan("stream refresh", () => refreshParts(runMultica, previous, parts)))),
        send: (topics) => send(key, { topics }),
      });
      live.applier = applier;
      live.stream = new MulticaStream({
        ...options.stream,
        target: () =>
          withConnection(connection, async () => {
            const { serverUrl, token, workspaceId } = await streamCredentials();
            return { url: streamUrl(serverUrl, workspaceId), token };
          }),
        onFrame: (frame) => applier.frame(frame),
        onState(up, reason) {
          watcher.setStreaming(up);
          if (up) console.log(`[multica] live stream connected${which}`);
          else console.error(`[multica] live stream down${which}: ${reason}; polling every ${watcher.interval / 1000} s until it is back`);
          send(key, { topics: [], stream: up });
        },
      });
    }
    lives.set(key, live);
    watcher.setFast(subscriberCount(key) > 0);
    watcher.start();
    live.stream?.start();
    return watcher;
  }

  // Starts a watcher per configured connection and stops the ones nobody needs any more.
  async function follow() {
    const list = await all.list().catch((error: unknown) => {
      console.error(`[multica] couldn't read the connections: ${(error as Error).message}`);
      return null;
    });
    if (!list || stopped) return;
    // A local connection has no Multica to poll; its subscribers poll Paseo themselves.
    configured = new Map(list.filter((connection) => !isLocalConnection(connection)).map((connection) => [connectionKey(connection), connection]));
    for (const connection of configured.values()) watcherFor(connection);
    for (const [key, live] of lives) {
      if (!configured.has(key) && subscriberCount(key) === 0) {
        stopLive(live);
        lives.delete(key);
      }
    }
  }

  // The SDK closes a subscription when the promise its handler returns settles, so the handler
  // only returns once the subscriber has gone (an error stays on the stream until then too).
  server.handle(liveSubscription, async (input, context) => {
    await watch(input, context);
    await untilAborted(context.signal);
  });

  async function watch(input: { connection?: string | null }, { push, signal, paseo }: { push: (event: { topics: string[]; error?: string | null; stream?: boolean }) => Promise<void>; signal: AbortSignal; paseo: Parameters<typeof localPaseo>[0] }) {
    if (signal.aborted) return;
    const deliver = (event: { topics: string[]; error?: string | null; stream?: boolean }) => {
      if (perfEnabled) void perfSpan("live push", async () => event, jsonBytes);
      void push(event).catch(() => {});
    };
    let connection: Connection;
    try {
      connection = await all.resolve(input.connection, paseo);
    } catch (error) {
      deliver({ topics: [], error: (error as Error).message });
      return;
    }
    if (signal.aborted) return;
    if (isLocalConnection(connection)) {
      const api = localPaseo(paseo);
      // Its looks (and the chat messages they send on) run as this connection, timers included.
      if (api) withConnection(connection, () => watchLocal(api, deliver, signal));
      else deliver({ topics: [], error: NO_LOCAL_API });
      // What the plugin itself changes (drafts, notes, archiving, agent tools) is announced at once.
      const stopLocal = listen(connectionKey(connection), deliver);
      signal.addEventListener("abort", stopLocal, { once: true });
      return;
    }
    const watcher = watcherFor(connection);
    const stop = listen(connectionKey(connection), deliver);
    signal.addEventListener("abort", stop, { once: true });
    if (watcher.lastError) deliver({ topics: [], error: watcher.lastError.message });
    // The client relaxes its own polling while Multica streams to this host.
    if (watcher.isStreaming) deliver({ topics: [], stream: true });
  }

  const stopCounting = onSubscriberCount((key, size) => {
    const live = lives.get(key);
    if (!live) return;
    live.watcher.setFast(size > 0);
    // Configured connections keep watching with nobody subscribed (for phone push).
    if (size === 0 && !configured.has(key)) {
      stopLive(live);
      lives.delete(key);
    }
  });
  const stopFollowing = all.subscribe(() => void follow());
  void follow();
  return () => {
    stopped = true;
    stopFollowing();
    stopCounting();
    for (const live of lives.values()) stopLive(live);
    lives.clear();
  };
}

export function untilAborted(signal: AbortSignal): Promise<void> {
  if (signal.aborted) return Promise.resolve();
  return new Promise((resolve) => signal.addEventListener("abort", () => resolve(), { once: true }));
}
