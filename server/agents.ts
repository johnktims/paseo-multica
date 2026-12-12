import type { IssueCard, Run } from "../shared/contracts.ts";

export const ACTIVE_RUN_STATUSES = ["queued", "dispatched", "running", "waiting_local_directory"];

export interface RawRun {
  id: string;
  status: string;
  created_at: string;
  agent_id?: string;
  issue_id?: string | null;
  // Multica's task kind: "direct" (a ticket), "chat" (with chat_session_id), "quick_create"; the
  // issue_id of the last two is "".
  kind?: string | null;
  chat_session_id?: string | null;
  started_at?: string | null;
  trigger_summary?: string | null;
  attribution?: {
    source?: string;
    evidence?: { kind?: string; ref_id?: string | null } | null;
    initiator?: { id?: string | null; name?: string | null } | null;
    originator?: { id?: string | null; name?: string | null } | null;
  } | null;
}

function words(text: string): string {
  const spaced = text.replace(/_/g, " ").trim();
  return spaced.charAt(0).toUpperCase() + spaced.slice(1);
}

// What started a run, as the execution log shows it: "Initial run", "Comment by Sam", "Assigned by
// Alex"; null when the run doesn't say. Multica sends no trigger_summary, so the attribution decides.
export function triggerText(run: RawRun, first = false): string | null {
  const kind = run.attribution?.evidence?.kind ?? "";
  const who = run.attribution?.initiator?.name ?? run.attribution?.originator?.name ?? null;
  if (/mention/.test(kind)) return who ? `Mention by ${who}` : "Mention";
  if (/comment|reply/.test(kind)) return who ? `Comment by ${who}` : "Comment";
  if (first) return "Initial run";
  if (/assign/.test(kind)) return who ? `Assigned by ${who}` : "Assigned";
  if (run.trigger_summary) return run.trigger_summary;
  return kind ? words(kind) : null;
}

export function isActiveRun(status: string): boolean {
  return ACTIVE_RUN_STATUSES.includes(status);
}

export type IssueActivity = NonNullable<IssueCard["activity"]>;

// Per ticket with an active run: `running` when any run is running (that run's agent), else
// `queued` (the newest queued, dispatched or waiting run's agent).
export function issueActivity(runs: RawRun[], agentNames: Map<string, string> = new Map(), agentEmojis: Map<string, string> = new Map()): Map<string, IssueActivity> {
  const newestFirst = runs
    .filter((run) => run.issue_id && isActiveRun(run.status))
    .sort((a, b) => (b.started_at ?? b.created_at ?? "").localeCompare(a.started_at ?? a.created_at ?? ""));
  const activity = new Map<string, IssueActivity>();
  for (const run of newestFirst) {
    const issueId = run.issue_id as string;
    const state = run.status === "running" ? "running" : "queued";
    const current = activity.get(issueId);
    if (current && (current.state === "running" || state === "queued")) continue;
    const name = run.agent_id ? agentNames.get(run.agent_id) : undefined;
    const emoji = run.agent_id ? agentEmojis.get(run.agent_id) : undefined;
    activity.set(issueId, { state, ...(run.agent_id ? { agentId: run.agent_id } : {}), ...(name ? { agentName: name } : {}), ...(emoji ? { agentEmoji: emoji } : {}) });
  }
  return activity;
}

export function summarizeRuns<T extends RawRun>(runs: T[]): { working: boolean; activeRuns: T[]; lastRun: T | null } {
  const newestFirst = [...runs].sort((a, b) => b.created_at.localeCompare(a.created_at));
  const activeRuns = newestFirst.filter((run) => ACTIVE_RUN_STATUSES.includes(run.status));
  const lastRun = newestFirst.find((run) => !ACTIVE_RUN_STATUSES.includes(run.status)) ?? null;
  return { working: activeRuns.length > 0, activeRuns, lastRun };
}

// `chats`: the workspace's chat titles by id, for chat turns (issue #157).
export function toRun(
  run: RawRun,
  agentName: string,
  issues: Map<string, { identifier: string; title: string }>,
  chats: ReadonlyMap<string, string> = new Map(),
): Run {
  const issue = run.issue_id ? issues.get(run.issue_id) : undefined;
  const chatId = run.chat_session_id || null;
  return {
    id: run.id,
    agentName,
    status: run.status,
    issueId: run.issue_id || null,
    issueIdentifier: issue?.identifier ?? null,
    issueTitle: issue?.title ?? null,
    startedAt: run.started_at ?? null,
    summary: triggerText(run),
    ...(chatId ? { chat: { id: chatId, title: chats.get(chatId) || null } } : {}),
    ...(!chatId && !run.issue_id && run.kind === "quick_create" ? { quickCreate: true } : {}),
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
