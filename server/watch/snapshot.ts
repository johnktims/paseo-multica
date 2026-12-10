import { issueActivity } from "../agents.ts";
import { multicaApi } from "../api.ts";
import { logOnce } from "../connection.ts";
import type { RawNotification } from "../issues.ts";
import { loadRuns, type ApiGet } from "../task-snapshot.ts";
import { chatSignature, type Snapshot } from "./diff.ts";

export type RunMultica = (args: string[]) => Promise<unknown>;

// Tickets updated this long before the previous poll are looked at again, so clock skew between
// this machine and the Multica server can't drop an update between two windows.
const UPDATE_OVERLAP_MS = 2 * 60_000;
const UPDATE_LOOKAHEAD_MS = 10 * 60_000;
const UPDATED_LIMIT = "100";

const updatedUnavailable = logOnce("watcher: updated tickets unavailable");
const chatsUnavailable = logOnce("watcher: chats unavailable");

export interface WatchSnapshot extends Snapshot {
  // Raw active notifications, for the push decision.
  notifications: RawNotification[];
  polledAt: number;
}

const apiGet: ApiGet = (path) => multicaApi("GET", path);

// One watcher tick: `inbox list`, `issue list` over the update window, GET
// /api/agent-task-snapshot for every active run (or, when that route fails, `agent list` and then
// `agent tasks` once per agent), and GET /api/chat/sessions for your chats. Nothing per ticket or
// per chat. The unread count comes from the inbox list
// (any change to it shows up there), so `inbox count` is not called.
export async function pollSnapshot(run: RunMultica, previous: WatchSnapshot | null, now = Date.now(), get: ApiGet = apiGet): Promise<WatchSnapshot> {
  const since = new Date((previous?.polledAt ?? now) - UPDATE_OVERLAP_MS).toISOString();
  const until = new Date(now + UPDATE_LOOKAHEAD_MS).toISOString();
  const [notifications, active, updated, chats] = await Promise.all([
    run(["inbox", "list"]) as Promise<RawNotification[] | null>,
    loadRuns(get, run, async () => ((await run(["agent", "list"])) ?? []) as { id: string }[]).then(({ runs }) => issueActivity(runs)),
    // Best effort: an older CLI without these flags only costs the board's live field updates.
    (
      run(["issue", "list", "--updated-since", since, "--updated-until", until, "--limit", UPDATED_LIMIT, "--fields", "id,updated_at"]) as Promise<{
        issues: { id: string; updated_at: string }[];
      } | null>
    ).then(
      (page) => {
        updatedUnavailable.ok();
        return Object.fromEntries((page?.issues ?? []).map((issue) => [issue.id, issue.updated_at]));
      },
      (error: Error) => {
        updatedUnavailable.fail(error.message);
        return {} as Record<string, string>;
      },
    ),
    // Best effort too: a server without chats (or a failed call) keeps the last list, so no change
    // is announced until one is seen.
    (get("/api/chat/sessions") as Promise<({ id: string } & Parameters<typeof chatSignature>[0])[] | null>).then(
      (list) => {
        chatsUnavailable.ok();
        return Object.fromEntries((Array.isArray(list) ? list : []).map((chat) => [chat.id, chatSignature(chat)]));
      },
      (error: Error) => {
        chatsUnavailable.fail(error.message);
        return previous?.chats;
      },
    ),
  ]);
  const list = notifications ?? [];
  return {
    inboxCount: list.filter((item) => item.read === false).length,
    inbox: list.map((item) => ({ id: item.id, issueId: item.issue_id, read: item.read !== false })),
    active: [...active.keys()].sort(),
    running: [...active].filter(([, activity]) => activity.state === "running").map(([id]) => id).sort(),
    updated,
    ...(chats ? { chats } : {}),
    notifications: list,
    polledAt: now,
  };
}
