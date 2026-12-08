import type { PluginServerContext } from "@getpaseo/plugin/server";
import type { Connection } from "../../shared/contracts.ts";
import { liveSubscription } from "../../shared/contracts.ts";
import { runMultica } from "../cli.ts";
import { connectionKey, DEFAULT_CONNECTION, withConnection } from "../connection.ts";
import type { Connections } from "../connections.ts";
import { diffTopics } from "./diff.ts";
import { listen, onSubscriberCount, send, subscriberCount } from "./hub.ts";
import { pollSnapshot, type WatchSnapshot } from "./snapshot.ts";
import { Watcher } from "./watcher.ts";

export type SnapshotHook = (previous: WatchSnapshot | null, next: WatchSnapshot) => void | Promise<void>;

// Starts the watchers and serves `multica.live`. The default connection's watcher always runs
// (slowly while nobody watches) and feeds the hooks (phone push). Another connection gets a watcher
// while at least one client subscribes to it. Returns the cleanup for the plugin entry.
export function startLive(server: PluginServerContext, all: Connections, hooks: SnapshotHook[] = []): () => void {
  const watchers = new Map<string, Watcher<WatchSnapshot>>();

  function watcherFor(connection: Connection): Watcher<WatchSnapshot> {
    const key = connectionKey(connection);
    let watcher = watchers.get(key);
    if (watcher) return watcher;
    const runHooks = key === connectionKey(DEFAULT_CONNECTION) ? hooks : [];
    watcher = new Watcher<WatchSnapshot>({
      poll: (previous) => withConnection(connection, () => pollSnapshot(runMultica, previous)),
      async onSnapshot(previous, next) {
        const topics = diffTopics(previous, next);
        if (topics.length > 0) send(key, { topics });
        for (const hook of runHooks) {
          try {
            await withConnection(connection, () => hook(previous, next));
          } catch (error) {
            console.error("[multica] watcher hook failed", error);
          }
        }
      },
      onError(message) {
        const which = connection.id === DEFAULT_CONNECTION.id ? "" : ` (${connection.label})`;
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

  server.handle(liveSubscription, async (input, { push, signal }) => {
    if (signal.aborted) return;
    const deliver = (event: { topics: string[]; error?: string | null }) => void push(event).catch(() => {});
    let connection: Connection;
    try {
      connection = await all.resolve(input.connection);
    } catch (error) {
      deliver({ topics: [], error: (error as Error).message });
      return;
    }
    if (signal.aborted) return;
    const watcher = watcherFor(connection);
    const stop = listen(connectionKey(connection), deliver);
    signal.addEventListener("abort", stop, { once: true });
    if (watcher.lastError) deliver({ topics: [], error: watcher.lastError.message });
  });

  const stopCounting = onSubscriberCount((key, size) => {
    const watcher = watchers.get(key);
    if (!watcher) return;
    watcher.setFast(size > 0);
    // Only the default connection keeps watching with nobody subscribed (for phone push).
    if (size === 0 && key !== connectionKey(DEFAULT_CONNECTION)) {
      watcher.stop();
      watchers.delete(key);
    }
  });
  watcherFor(DEFAULT_CONNECTION);
  return () => {
    stopCounting();
    for (const watcher of watchers.values()) watcher.stop();
    watchers.clear();
  };
}
