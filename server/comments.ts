export interface ThreadableComment {
  id: string;
  parent_id: string | null;
  created_at: string;
}

export function buildThreads<T extends ThreadableComment>(comments: T[]): { root: T; replies: T[] }[] {
  const byId = new Map(comments.map((comment) => [comment.id, comment]));
  const rootIdOf = (comment: T): string => {
    let current = comment;
    const seen = new Set<string>();
    while (current.parent_id && byId.has(current.parent_id) && !seen.has(current.id)) {
      seen.add(current.id);
      current = byId.get(current.parent_id)!;
    }
    return current.id;
  };
  const chronological = [...comments].sort((a, b) => a.created_at.localeCompare(b.created_at));
  const threads = new Map<string, { root: T; replies: T[] }>();
  for (const comment of chronological) {
    const rootId = rootIdOf(comment);
    if (rootId === comment.id) threads.set(rootId, { root: comment, replies: threads.get(rootId)?.replies ?? [] });
    else {
      const thread = threads.get(rootId) ?? { root: byId.get(rootId)!, replies: [] };
      thread.replies.push(comment);
      threads.set(rootId, thread);
    }
  }
  return [...threads.values()].sort((a, b) => a.root.created_at.localeCompare(b.root.created_at));
}
