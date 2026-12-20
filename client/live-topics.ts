// Which TanStack Query keys a live-update topic makes stale on one source. Keys are prefixes:
// ["multica", <source>, "issues"] covers every board selection on that source.

export type QueryKey = readonly string[];

export function keysForTopics(topics: readonly string[], source: string): QueryKey[] {
  const keys = new Map<string, QueryKey>();
  const add = (...key: string[]) => keys.set(JSON.stringify(key), ["multica", source, ...key]);
  for (const topic of topics) {
    if (topic === "inbox") {
      add("inbox-list");
      add("inbox-count");
    } else if (topic === "runs") {
      // Board cards, the Working list and inbox rows carry the running pulse; the Agents tab lists runs.
      add("issues");
      add("inbox-list");
      add("agents");
      // Run directories (issue #63): the navigation's ticket keys on Paseo workspaces, a ticket's links.
      add("workdirs");
      add("workdir");
    } else if (topic === "issues") {
      add("issues");
    } else if (topic === "prs") {
      // The Pull requests list (SWE-1465): sent when a first build answered before its scan ended.
      add("pr-list");
    } else if (topic === "chats") {
      // Chat (issue #100): every list of chats and the navigation's unread count read it.
      add("chats");
    } else if (topic.startsWith("chat:") && topic.length > "chat:".length) {
      add("chat", topic.slice("chat:".length));
    } else if (topic.startsWith("issue:") && topic.length > "issue:".length) {
      const id = topic.slice("issue:".length);
      add("issue", id);
      add("comments", id);
      add("activity", id);
    }
  }
  return [...keys.values()];
}

// After the stream was down (reconnect, plugin reload) events may have been missed.
export function resyncKeys(source: string): QueryKey[] {
  return [...keysForTopics(["inbox", "runs", "chats"], source), ...["issue", "comments", "activity", "chat"].map((key) => ["multica", source, key])];
}

// The live state once a (re)opened subscription is ready. A healthy watcher never sends
// `error: null`, so an error from before the reconnect would stay on screen: clear it, unless this
// subscription has already reported one of its own.
export function readyState<S extends { live: boolean; error: string | null }>(state: S, errorSinceOpen: boolean): S {
  return { ...state, live: true, error: errorSinceOpen ? state.error : null };
}
