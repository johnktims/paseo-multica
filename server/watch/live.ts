import type { PluginServerContext } from "@getpaseo/plugin/server";
import { liveSubscription } from "../../shared/contracts.ts";
import { runMultica } from "../cli.ts";
import { diffTopics } from "./diff.ts";
import { listen, onSubscriberCount, send, subscriberCount } from "./hub.ts";
import { pollSnapshot, type WatchSnapshot } from "./snapshot.ts";
import { Watcher } from "./watcher.ts";

export type SnapshotHook = (previous: WatchSnapshot | null, next: WatchSnapshot) => void | Promise<void>;

// Starts the watcher and serves `multica.live`. Returns the cleanup for the plugin entry.
export function startLive(server: PluginServerContext, hooks: SnapshotHook[] = []): () => void {
  const watcher = new Watcher<WatchSnapshot>({
    poll: (previous) => pollSnapshot(runMultica, previous),
    async onSnapshot(previous, next) {
      const topics = diffTopics(previous, next);
      if (topics.length > 0) send({ topics });
      for (const hook of hooks) {
        try {
          await hook(previous, next);
        } catch (error) {
          console.error("[multica] watcher hook failed", error);
        }
      }
    },
    onError(message) {
      if (message) console.error(`[multica] watcher poll failed: ${message}`);
      else console.log("[multica] watcher recovered");
      send({ topics: [], error: message });
    },
  });

  server.handle(liveSubscription, (_input, { push, signal }) => {
    if (signal.aborted) return;
    const deliver = (event: { topics: string[]; error?: string | null }) => void push(event).catch(() => {});
    const stop = listen(deliver);
    signal.addEventListener("abort", stop, { once: true });
    if (watcher.lastError) deliver({ topics: [], error: watcher.lastError.message });
  });

  const stopCounting = onSubscriberCount((size) => watcher.setFast(size > 0));
  watcher.setFast(subscriberCount() > 0);
  watcher.start();
  return () => {
    stopCounting();
    watcher.stop();
  };
}
