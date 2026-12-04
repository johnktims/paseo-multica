import { useSyncExternalStore } from "react";
import type { QueuedReply } from "./issue-chat";
import { DEFAULT_ASSIGNEE_FILTER } from "./assignee-filter";
import { DEFAULT_QUEUE_CATEGORIES } from "./queue";

export type FailedReply = QueuedReply & { error: string };

interface Session {
  categories: string[];
  assignees: string[];
  pendingSends: number;
  failedReplies: Map<string, FailedReply>;
}

let session: Session = { categories: DEFAULT_QUEUE_CATEGORIES, assignees: DEFAULT_ASSIGNEE_FILTER, pendingSends: 0, failedReplies: new Map() };
const listeners = new Set<() => void>();

function update(change: (current: Session) => Session) {
  session = change(session);
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function useSession(): Session {
  return useSyncExternalStore(subscribe, () => session);
}

export function setQueueCategories(categories: string[]) {
  update((current) => ({ ...current, categories }));
}

export function toggleAssignee(key: string) {
  update((current) => ({
    ...current,
    assignees: current.assignees.includes(key) ? current.assignees.filter((k) => k !== key) : [...current.assignees, key],
  }));
}

export function sendInBackground(reply: QueuedReply, post: () => Promise<unknown>, onFailure: (message: string) => void, onSuccess: () => void) {
  update((current) => {
    const failedReplies = new Map(current.failedReplies);
    failedReplies.delete(reply.issueId);
    return { ...current, pendingSends: current.pendingSends + 1, failedReplies };
  });
  post()
    .then(onSuccess)
    .catch((failure: Error) => {
      update((current) => ({ ...current, failedReplies: new Map(current.failedReplies).set(reply.issueId, { ...reply, error: failure.message }) }));
      onFailure(failure.message);
    })
    .finally(() => update((current) => ({ ...current, pendingSends: current.pendingSends - 1 })));
}
