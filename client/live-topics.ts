// Which TanStack Query keys a live-update topic makes stale. Keys are prefixes: ["multica", "issues"]
// covers every board selection.

export type QueryKey = readonly string[];

export function keysForTopics(topics: readonly string[]): QueryKey[] {
  const keys = new Map<string, QueryKey>();
  const add = (...key: string[]) => keys.set(JSON.stringify(key), key);
  for (const topic of topics) {
    if (topic === "inbox") {
      add("multica", "inbox-list");
      add("multica", "inbox-count");
    } else if (topic === "runs") {
      // Board cards and inbox rows carry the running pulse; the Agents tab lists runs.
      add("multica", "issues");
      add("multica", "inbox-list");
      add("multica", "agents");
    } else if (topic === "issues") {
      add("multica", "issues");
    } else if (topic.startsWith("issue:") && topic.length > "issue:".length) {
      const id = topic.slice("issue:".length);
      add("multica", "issue", id);
      add("multica", "comments", id);
      add("multica", "activity", id);
    }
  }
  return [...keys.values()];
}

// After the stream was down (reconnect, plugin reload) events may have been missed.
export const RESYNC_KEYS: QueryKey[] = [...keysForTopics(["inbox", "runs"]), ["multica", "issue"], ["multica", "comments"], ["multica", "activity"]];
