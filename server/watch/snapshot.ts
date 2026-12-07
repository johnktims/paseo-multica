import { activeIssueIds, type RawRun } from "../agents.ts";
import type { RawNotification } from "../issues.ts";
import type { Snapshot } from "./diff.ts";

export type RunMultica = (args: string[]) => Promise<unknown>;

const RECENT_RUNS_PER_AGENT = "20";
// Tickets updated this long before the previous poll are looked at again, so clock skew between
// this machine and the Multica server can't drop an update between two windows.
const UPDATE_OVERLAP_MS = 2 * 60_000;
const UPDATE_LOOKAHEAD_MS = 10 * 60_000;
const UPDATED_LIMIT = "100";

let reportedUpdatedError: string | null = null;

export interface WatchSnapshot extends Snapshot {
  // Raw active notifications, for the push decision.
  notifications: RawNotification[];
  polledAt: number;
}

// One watcher tick: `inbox list`, `agent list`, `issue list` over the update window, then
// `agent tasks` once per agent. Nothing per ticket. The unread count comes from the inbox list
// (any change to it shows up there), so `inbox count` is not called.
export async function pollSnapshot(run: RunMultica, previous: WatchSnapshot | null, now = Date.now()): Promise<WatchSnapshot> {
  const since = new Date((previous?.polledAt ?? now) - UPDATE_OVERLAP_MS).toISOString();
  const until = new Date(now + UPDATE_LOOKAHEAD_MS).toISOString();
  const [notifications, active, updated] = await Promise.all([
    run(["inbox", "list"]) as Promise<RawNotification[] | null>,
    (async () => {
      const agents = ((await run(["agent", "list"])) ?? []) as { id: string }[];
      const runs = await Promise.all(
        agents.map(async (agent) => ((await run(["agent", "tasks", agent.id, "--limit", RECENT_RUNS_PER_AGENT])) ?? []) as RawRun[]),
      );
      return [...activeIssueIds(runs.flat())].sort();
    })(),
    // Best effort: an older CLI without these flags only costs the board's live field updates.
    (
      run(["issue", "list", "--updated-since", since, "--updated-until", until, "--limit", UPDATED_LIMIT, "--fields", "id,updated_at"]) as Promise<{
        issues: { id: string; updated_at: string }[];
      } | null>
    ).then(
      (page) => {
        reportedUpdatedError = null;
        return Object.fromEntries((page?.issues ?? []).map((issue) => [issue.id, issue.updated_at]));
      },
      (error: Error) => {
        if (reportedUpdatedError !== error.message) console.error(`[multica] watcher: updated tickets unavailable: ${error.message}`);
        reportedUpdatedError = error.message;
        return {} as Record<string, string>;
      },
    ),
  ]);
  const list = notifications ?? [];
  return {
    inboxCount: list.filter((item) => item.read === false).length,
    inbox: list.map((item) => ({ id: item.id, issueId: item.issue_id, read: item.read !== false })),
    active,
    updated,
    notifications: list,
    polledAt: now,
  };
}
