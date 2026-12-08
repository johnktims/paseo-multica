// Every active agent run in the workspace, for the board pulse, the inbox and the watcher.
import type { RawRun } from "./agents.ts";

export type ApiGet = (path: string) => Promise<unknown>;
export type RunMultica = (args: string[]) => Promise<unknown>;

export const TASK_SNAPSHOT_PATH = "/api/agent-task-snapshot";
const RECENT_RUNS_PER_AGENT = "20";

let reportedFallback: string | null = null;

export interface LoadedRuns {
  runs: RawRun[];
  // "snapshot" for the one HTTP call, "agents" for the per-agent CLI fallback.
  source: "snapshot" | "agents";
}

// One request, GET /api/agent-task-snapshot: every queued, dispatched, running or waiting task plus
// each agent's latest finished one. When that route fails (an older server, a network error), falls
// back to `agent tasks` once per agent, which needs the agent list.
export async function loadRuns(apiGet: ApiGet, run: RunMultica, agents: () => Promise<{ id: string }[]>): Promise<LoadedRuns> {
  try {
    const body = await apiGet(TASK_SNAPSHOT_PATH);
    if (!Array.isArray(body)) throw new Error(`GET ${TASK_SNAPSHOT_PATH}: unexpected response shape`);
    reportedFallback = null;
    return { runs: body as RawRun[], source: "snapshot" };
  } catch (error) {
    const message = (error as Error).message;
    if (reportedFallback !== message) console.error(`[multica] task snapshot unavailable, asking each agent instead: ${message}`);
    reportedFallback = message;
  }
  const list = (await agents()) ?? [];
  const runs = await Promise.all(
    list.map(async (agent) => {
      const tasks = ((await run(["agent", "tasks", agent.id, "--limit", RECENT_RUNS_PER_AGENT])) ?? []) as RawRun[];
      return tasks.map((task) => ({ ...task, agent_id: task.agent_id ?? agent.id }));
    }),
  );
  return { runs: runs.flat(), source: "agents" };
}
