import { issueActivity } from "../agents.ts";
import { multicaApi } from "../api.ts";
import { logOnce } from "../connection.ts";
import type { RawNotification } from "../issues.ts";
import { loadRuns, type ApiGet } from "../task-snapshot.ts";
import { connectionKey } from "../connection.ts";
import { issueStore, noteRuns, updatedWindow } from "../issue-store.ts";
import { chatSignature, type Snapshot } from "./diff.ts";

export type RunMultica = (args: string[]) => Promise<unknown>;

const updatedUnavailable = logOnce("watcher: updated tickets unavailable");
const chatsUnavailable = logOnce("watcher: chats unavailable");

export interface WatchSnapshot extends Snapshot {
  // Raw active notifications, for the push decision.
  notifications: RawNotification[];
  polledAt: number;
  // The chat turns in the task snapshot (id and status) and when the chat list was last read, so
  // the list is only read again when a turn starts or ends (issue #128).
  chatTurns?: string;
  chatsAt?: number;
}

// The chat list is read again at least this often, for changes made elsewhere that start no turn
// (a chat read, renamed or archived in Multica).
export const CHAT_BACKSTOP_MS = 60_000;
// While Multica's event stream is up (issue #134) its chat events cover those changes; the list is
// read again only this often.
export const STREAM_CHAT_BACKSTOP_MS = 10 * 60_000;

// Connections whose chats this plugin changed since the last poll, so it reads them again.
const staleChats = new Set<string>();
export function chatsChanged(key = connectionKey()): void {
  staleChats.add(key);
}

// The chat turns in a task snapshot: any task with a chat, active or the agent's latest finished
// one, so a turn that started and ended between two polls still changes it. Null when the runs
// came from the per-agent fallback, which says nothing reliable about chats.
function chatTurns(runs: { id: string; status?: string; chat_session_id?: string | null }[], source: string): string | null {
  if (source !== "snapshot") return null;
  return runs
    .filter((run) => run.chat_session_id)
    .map((run) => `${run.id}:${run.status ?? ""}`)
    .sort()
    .join(",");
}

const apiGet: ApiGet = (path) => multicaApi("GET", path);

// One watcher tick: `inbox list`, GET /api/issues over the update window (`issue list
// --updated-since` when that route fails), GET /api/agent-task-snapshot for every active run (or,
// when that route fails, `agent list` and then `agent tasks` once per agent), and GET
// /api/chat/sessions for your chats when a chat turn started or ended (the task snapshot has chat
// turns too), when this plugin changed a chat, or once a minute. Nothing per ticket or per chat. The unread count comes from the
// inbox list (any change to it shows up there), so `inbox count` is not called. The updated tickets
// (full rows) and the runs also keep the server's ticket copy current (issue-store.ts), so the
// reads the topics cause answer from memory.
export async function pollSnapshot(run: RunMultica, previous: WatchSnapshot | null, now = Date.now(), get: ApiGet = apiGet, chatBackstopMs = CHAT_BACKSTOP_MS): Promise<WatchSnapshot> {
  const key = connectionKey();
  const runs = loadRunsPart(run, get, now);
  const [inbox, active, updated, chatState] = await Promise.all([
    loadInboxPart(run),
    runs,
    // Best effort: an older CLI without these flags only costs the board's live field updates.
    updatedWindow(get, run, previous?.polledAt ?? now, now).then(
      (window) => {
        updatedUnavailable.ok();
        issueStore.patch(key, window.issues, now, window.complete);
        return Object.fromEntries(window.issues.map((issue) => [issue.id, issue.updated_at ?? ""]));
      },
      (error: Error) => {
        updatedUnavailable.fail(error.message);
        return {} as Record<string, string>;
      },
    ),
    runs.then(({ turns }) => pollChats(get, previous, turns, key, now, chatBackstopMs)),
  ]);
  const { chats, chatsAt, turns } = chatState;
  return {
    ...inbox,
    active: active.active,
    running: active.running,
    updated,
    ...(chats ? { chats } : {}),
    ...(turns !== null ? { chatTurns: turns } : {}),
    ...(chatsAt !== undefined ? { chatsAt } : {}),
    polledAt: now,
  };
}

// The inbox part of a snapshot: one `inbox list`.
export async function loadInboxPart(run: RunMultica): Promise<Pick<WatchSnapshot, "inboxCount" | "inbox" | "notifications">> {
  const list = ((await run(["inbox", "list"])) as RawNotification[] | null) ?? [];
  return {
    inboxCount: list.filter((item) => item.read === false).length,
    inbox: list.map((item) => ({ id: item.id, issueId: item.issue_id, read: item.read !== false })),
    notifications: list,
  };
}

// The runs part: one task snapshot (the per-agent fallback when the route fails). Also keeps the
// ticket copy's runs current.
export async function loadRunsPart(run: RunMultica, get: ApiGet = apiGet, now = Date.now()): Promise<{ active: string[]; running: string[]; turns: string | null }> {
  const { runs: list, source } = await loadRuns(get, run, async () => ((await run(["agent", "list"])) ?? []) as { id: string }[]);
  noteRuns(list, now);
  const active = issueActivity(list);
  return {
    active: [...active.keys()].sort(),
    running: [...active].filter(([, activity]) => activity.state === "running").map(([id]) => id).sort(),
    turns: chatTurns(list as Parameters<typeof chatTurns>[0], source),
  };
}

// What the event stream (issue #134) asks to read again: the parts its events touched.
export interface StreamParts {
  inbox?: boolean;
  runs?: boolean;
  chats?: boolean;
  // Tickets the stream already applied to the ticket copy: id -> updated_at.
  updated?: Record<string, string>;
}

// The next snapshot after stream events: `previous` with just those parts read again (one call
// each: `inbox list`, the task snapshot, the chat list). Null when nothing changed.
export async function refreshParts(run: RunMultica, previous: WatchSnapshot, parts: StreamParts, now = Date.now(), get: ApiGet = apiGet): Promise<WatchSnapshot | null> {
  const key = connectionKey();
  const [inbox, runs] = await Promise.all([parts.inbox ? loadInboxPart(run) : null, parts.runs ? loadRunsPart(run, get, now) : null]);
  let chats: { chats: Snapshot["chats"]; chatsAt: number | undefined } | null = null;
  if (parts.chats || (runs && runs.turns !== (previous.chatTurns ?? null))) {
    if (parts.chats) staleChats.add(key);
    chats = await pollChats(get, previous, runs?.turns ?? previous.chatTurns ?? null, key, now);
  }
  const next: WatchSnapshot = {
    ...previous,
    ...(inbox ?? {}),
    ...(runs ? { active: runs.active, running: runs.running, ...(runs.turns !== null ? { chatTurns: runs.turns } : {}) } : {}),
    ...(chats?.chats ? { chats: chats.chats } : {}),
    ...(chats?.chatsAt !== undefined ? { chatsAt: chats.chatsAt } : {}),
    ...(parts.updated && Object.keys(parts.updated).length ? { updated: { ...previous.updated, ...parts.updated } } : {}),
  };
  return next;
}

type ChatSessionRow = { id: string } & Parameters<typeof chatSignature>[0];

// Reads /api/chat/sessions only when something may have changed; otherwise keeps the last list.
// Best effort: a server without chats (or a failed call) keeps the last list, so no change is
// announced until one is seen.
async function pollChats(get: ApiGet, previous: WatchSnapshot | null, turns: string | null, key: string, now: number, backstopMs = CHAT_BACKSTOP_MS): Promise<{ chats: Snapshot["chats"]; chatsAt: number | undefined; turns: string | null }> {
  const stale = staleChats.delete(key);
  const due =
    stale ||
    !previous?.chats ||
    previous.chatsAt === undefined ||
    turns === null ||
    turns !== previous.chatTurns ||
    now - previous.chatsAt >= backstopMs;
  if (!due) return { chats: previous.chats, chatsAt: previous.chatsAt, turns };
  try {
    const list = (await get("/api/chat/sessions")) as ChatSessionRow[] | null;
    chatsUnavailable.ok();
    return { chats: Object.fromEntries((Array.isArray(list) ? list : []).map((chat) => [chat.id, chatSignature(chat)])), chatsAt: now, turns };
  } catch (error) {
    chatsUnavailable.fail((error as Error).message);
    if (stale) staleChats.add(key);
    // Keep the old turns so the next poll tries again.
    return { chats: previous?.chats, chatsAt: previous?.chatsAt, turns: previous?.chatTurns ?? null };
  }
}
