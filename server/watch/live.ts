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
import { pollSnapshot, type WatchSnapshot } from "./snapshot.ts";
import { Watcher } from "./watcher.ts";

// What a hook knows about the poll's connection: which one, and how many the host has (a push
// names the connection only when there is more than one).
export interface HookSource {
  connection: Connection;
  connectionCount: number;
}

export type SnapshotHook = (previous: WatchSnapshot | null, next: WatchSnapshot, source: HookSource) => void | Promise<void>;

// Starts the watchers and serves `multica.live`. Every connection set up on the host has a watcher
// that always runs (every 60 s while nobody watches it, every 10 s while someone does) and feeds the
// hooks (phone push). Watchers follow the connections setting: a new connection starts one, and a
// removed or edited one stops its old one. Returns the cleanup for the plugin entry.
export function startLive(server: PluginServerContext, all: Connections, hooks: SnapshotHook[] = []): () => void {
  const watchers = new Map<string, Watcher<WatchSnapshot>>();
  // The connections from the setting, by key; their watchers stay up with no subscriber.
  let configured = new Map<string, Connection>();
  let stopped = false;

  function watcherFor(connection: Connection): Watcher<WatchSnapshot> {
    const key = connectionKey(connection);
    let watcher = watchers.get(key);
    if (watcher) return watcher;
    const which = configured.size > 1 ? ` (${connection.label})` : "";
    watcher = new Watcher<WatchSnapshot>({
      poll: (previous) => withConnection(connection, () => perfSpan("watcher tick", () => pollSnapshot(runMultica, previous))),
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
    watchers.set(key, watcher);
    watcher.setFast(subscriberCount(key) > 0);
    watcher.start();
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
    for (const [key, watcher] of watchers) {
      if (!configured.has(key) && subscriberCount(key) === 0) {
        watcher.stop();
        watchers.delete(key);
      }
    }
  }

  // The SDK closes a subscription when the promise its handler returns settles, so the handler
  // only returns once the subscriber has gone (an error stays on the stream until then too).
  server.handle(liveSubscription, async (input, context) => {
    await watch(input, context);
    await untilAborted(context.signal);
  });

  async function watch(input: { connection?: string | null }, { push, signal, paseo }: { push: (event: { topics: string[]; error?: string | null }) => Promise<void>; signal: AbortSignal; paseo: Parameters<typeof localPaseo>[0] }) {
    if (signal.aborted) return;
    const deliver = (event: { topics: string[]; error?: string | null }) => {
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
      if (api) watchLocal(api, deliver, signal);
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
  }

  const stopCounting = onSubscriberCount((key, size) => {
    const watcher = watchers.get(key);
    if (!watcher) return;
    watcher.setFast(size > 0);
    // Configured connections keep watching with nobody subscribed (for phone push).
    if (size === 0 && !configured.has(key)) {
      watcher.stop();
      watchers.delete(key);
    }
  });
  const stopFollowing = all.subscribe(() => void follow());
  void follow();
  return () => {
    stopped = true;
    stopFollowing();
    stopCounting();
    for (const watcher of watchers.values()) watcher.stop();
    watchers.clear();
  };
}

export function untilAborted(signal: AbortSignal): Promise<void> {
  if (signal.aborted) return Promise.resolve();
  return new Promise((resolve) => signal.addEventListener("abort", () => resolve(), { once: true }));
}
