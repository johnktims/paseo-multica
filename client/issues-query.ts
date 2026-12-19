// Long lists after their first load (performance round 3): a refetch asks only for the changes since
// the version this client holds (shared/issues-delta.ts) and patches its copy, instead of fetching
// the whole list on every live update: a board's tickets, a ticket's comment threads, a chat's
// messages. A host whose plugin predates it gets the whole answer, as before.
import type { RpcInput } from "@getpaseo/plugin";
import { useCallback } from "react";
import { chatRpc, chatSinceRpc, commentsRpc, commentPageRpc, commentsSinceRpc, issuesRpc, issuesSinceRpc, type IssueCard } from "../shared/contracts";
import { applyDelta, applyObjectDelta } from "../shared/issues-delta";
import { callOn, sourceKey, useSource, type Source } from "./source";

type Comments = Awaited<ReturnType<typeof loadCommentsWhole>>;
type Chat = Awaited<ReturnType<typeof loadChatWhole>>;

// What this client last got for each list, and the server's version for it. A few dozen lists at
// most: the oldest goes first (its next load is a whole one).
const HELD = 48;
const held = new Map<string, { value: unknown; version: string }>();
// Kinds on hosts (and connections) that answered "Unknown plugin RPC": the whole answer each time.
const noDelta = new Set<string>();

function hold(key: string, value: unknown, version: string) {
  held.delete(key);
  held.set(key, { value, version });
  if (held.size > HELD) held.delete(held.keys().next().value!);
}

// A host whose plugin predates the *.since RPCs answers that it has no such RPC. Any answer like it
// (whatever words that Paseo uses) falls back: the whole answer is never wrong, only bigger.
const unknownRpc = (error: unknown) => /unknown|not found|no handler|not registered|unsupported/i.test(error instanceof Error ? error.message : String(error));

async function withDelta<T, D extends { version: string }>(
  kind: string,
  source: Source,
  list: string,
  whole: () => Promise<T>,
  since: (version: string | null) => Promise<D>,
  apply: (previous: T | undefined, delta: D) => T | null,
): Promise<T> {
  const host = `${kind}#${sourceKey(source)}`;
  if (noDelta.has(host)) return whole();
  const key = `${host}#${list}`;
  const mine = held.get(key) as { value: T; version: string } | undefined;
  let delta: D;
  try {
    delta = await since(mine?.version ?? null);
  } catch (error) {
    if (!unknownRpc(error)) throw error;
    noDelta.add(host);
    return whole();
  }
  let value = apply(mine?.value, delta);
  if (value === null) {
    // The patched copy doesn't match the server's: take all of it.
    delta = await since(null);
    value = apply(undefined, delta);
    if (value === null) return whole();
  }
  hold(key, value, delta.version);
  return value;
}

const projectsKey = (projectIds: readonly string[] | null) => (projectIds === null ? "*" : [...projectIds].sort().join(","));

export function loadIssues(source: Source, projectIds: string[] | null): Promise<IssueCard[]> {
  return withDelta(
    "issues",
    source,
    projectsKey(projectIds),
    () => callOn(source, issuesRpc, { projectIds }),
    (since) => callOn(source, issuesSinceRpc, { projectIds, since }),
    (previous, delta) => (delta.full ? delta.rows : previous ? applyDelta(previous, delta) : null),
  );
}

// The whole list again (pull to refresh asks the server to list every ticket afresh).
export async function loadIssuesFresh(source: Source, projectIds: string[] | null): Promise<IssueCard[]> {
  const cards = await callOn(source, issuesRpc, { projectIds, fresh: true });
  held.delete(`issues#${sourceKey(source)}#${projectsKey(projectIds)}`);
  return cards;
}

// For the surrounding source, in issuesRpc's shape: `fresh` lists every ticket afresh.
export function useIssuesLoader(): (input: { projectIds: string[] | null; fresh?: boolean }) => Promise<IssueCard[]> {
  const source = useSource();
  const key = sourceKey(source);
  return useCallback((input) => (input.fresh ? loadIssuesFresh(source, input.projectIds) : loadIssues(source, input.projectIds)), [key]);
}

function loadCommentsWhole(source: Source, issueId: string) {
  return callOn(source, commentsRpc, { issueId });
}

export function loadComments(source: Source, issueId: string): Promise<Comments> {
  return withDelta(
    "comments",
    source,
    issueId,
    () => loadCommentsWhole(source, issueId),
    (since) => callOn(source, commentsSinceRpc, { issueId, since }),
    (previous, delta) => applyObjectDelta<Comments, "threads">(previous, delta, "threads", (thread) => thread.root.id),
  );
}

async function loadCommentPage(source: Source, input: RpcInput<typeof commentPageRpc>) {
  const host = `comment-page#${sourceKey(source)}`;
  if (!noDelta.has(host)) {
    try {
      return await callOn(source, commentPageRpc, input);
    } catch (error) {
      if (!unknownRpc(error)) throw error;
      noDelta.add(host);
    }
  }
  return { ...await loadComments(source, input.issueId), next: undefined };
}

function loadChatWhole(source: Source, chatId: string) {
  return callOn(source, chatRpc, { chatId });
}

export function loadChat(source: Source, chatId: string): Promise<Chat> {
  return withDelta(
    "chat",
    source,
    chatId,
    () => loadChatWhole(source, chatId),
    (since) => callOn(source, chatSinceRpc, { chatId, since }),
    (previous, delta) => applyObjectDelta<Chat, "messages">(previous, delta, "messages"),
  );
}

// The same for the surrounding source.
export function useCommentsLoader(): (input: { issueId: string }) => Promise<Comments> {
  const source = useSource();
  const key = sourceKey(source);
  return useCallback((input) => loadComments(source, input.issueId), [key]);
}

export function useCommentPageLoader() {
  const source = useSource();
  const key = sourceKey(source);
  return useCallback((input: RpcInput<typeof commentPageRpc>) => loadCommentPage(source, input), [key]);
}

export function useChatLoader(): (input: { chatId: string }) => Promise<Chat> {
  const source = useSource();
  const key = sourceKey(source);
  return useCallback((input) => loadChat(source, input.chatId), [key]);
}
