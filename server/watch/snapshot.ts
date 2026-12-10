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
export async function pollSnapshot(run: RunMultica, previous: WatchSnapshot | null, now = Date.now(), get: ApiGet = apiGet): Promise<WatchSnapshot> {
  const key = connectionKey();
  const runs = loadRuns(get, run, async () => ((await run(["agent", "list"])) ?? []) as { id: string }[]);
  const [notifications, active, updated, chatState] = await Promise.all([
    run(["inbox", "list"]) as Promise<RawNotification[] | null>,
    runs.then(({ runs: list }) => {
      noteRuns(list, now);
      return issueActivity(list);
    }),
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
    runs.then(({ runs: list, source }) => pollChats(get, previous, chatTurns(list as Parameters<typeof chatTurns>[0], source), key, now)),
  ]);
  const { chats, chatsAt, turns } = chatState;
  const list = notifications ?? [];
  return {
    inboxCount: list.filter((item) => item.read === false).length,
    inbox: list.map((item) => ({ id: item.id, issueId: item.issue_id, read: item.read !== false })),
    active: [...active.keys()].sort(),
    running: [...active].filter(([, activity]) => activity.state === "running").map(([id]) => id).sort(),
    updated,
    ...(chats ? { chats } : {}),
    ...(turns !== null ? { chatTurns: turns } : {}),
    ...(chatsAt !== undefined ? { chatsAt } : {}),
    notifications: list,
    polledAt: now,
  };
}

type ChatSessionRow = { id: string } & Parameters<typeof chatSignature>[0];

// Reads /api/chat/sessions only when something may have changed; otherwise keeps the last list.
// Best effort: a server without chats (or a failed call) keeps the last list, so no change is
// announced until one is seen.
async function pollChats(get: ApiGet, previous: WatchSnapshot | null, turns: string | null, key: string, now: number): Promise<{ chats: Snapshot["chats"]; chatsAt: number | undefined; turns: string | null }> {
  const stale = staleChats.delete(key);
  const due =
    stale ||
    !previous?.chats ||
    previous.chatsAt === undefined ||
    turns === null ||
    turns !== previous.chatTurns ||
    now - previous.chatsAt >= CHAT_BACKSTOP_MS;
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
