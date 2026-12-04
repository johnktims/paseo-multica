import type { Thread } from "../shared/contracts.ts";

export function newestCommentId(threads: Thread[]): string | null {
  const all = threads.flatMap((thread) => [thread.root, ...thread.replies]);
  if (all.length === 0) return null;
  return all.reduce((newest, comment) => (comment.createdAt > newest.createdAt ? comment : newest)).id;
}
