import type { Run } from "../shared/contracts.ts";

export const ACTIVE_RUN_STATUSES = ["queued", "dispatched", "running", "waiting_local_directory"];

export interface RawRun {
  id: string;
  status: string;
  created_at: string;
  agent_id?: string;
  issue_id?: string | null;
  started_at?: string | null;
  trigger_summary?: string | null;
}

export function isActiveRun(status: string): boolean {
  return ACTIVE_RUN_STATUSES.includes(status);
}

export function activeIssueIds(runs: RawRun[]): Set<string> {
  return new Set(runs.filter((run) => run.issue_id && isActiveRun(run.status)).map((run) => run.issue_id as string));
}

export function summarizeRuns<T extends RawRun>(runs: T[]): { working: boolean; activeRuns: T[]; lastRun: T | null } {
  const newestFirst = [...runs].sort((a, b) => b.created_at.localeCompare(a.created_at));
  const activeRuns = newestFirst.filter((run) => ACTIVE_RUN_STATUSES.includes(run.status));
  const lastRun = newestFirst.find((run) => !ACTIVE_RUN_STATUSES.includes(run.status)) ?? null;
  return { working: activeRuns.length > 0, activeRuns, lastRun };
}

export function toRun(
  run: RawRun,
  agentName: string,
  issues: Map<string, { identifier: string; title: string }>,
): Run {
  const issue = run.issue_id ? issues.get(run.issue_id) : undefined;
  return {
    id: run.id,
    agentName,
    status: run.status,
    issueId: run.issue_id ?? null,
    issueIdentifier: issue?.identifier ?? null,
    issueTitle: issue?.title ?? null,
    startedAt: run.started_at ?? null,
    summary: run.trigger_summary ?? null,
  };
}

export interface InvocableAgent {
  id: string;
  name: string;
  owner_id: string;
  permission_mode: string;
  invocation_targets?: { target_type: string; target_id: string }[] | null;
}

export function usableAgents<T extends InvocableAgent>(agents: T[], userId: string): T[] {
  return agents.filter(
    (agent) =>
      agent.owner_id === userId ||
      (agent.permission_mode === "public_to" &&
        (agent.invocation_targets ?? []).some(
          (target) => target.target_type === "workspace" || (target.target_type === "member" && target.target_id === userId),
        )),
  );
}
