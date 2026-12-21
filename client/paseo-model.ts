// Pure parts of the navigation's Paseo section (issue #63): how agents and workspaces are ordered
// and labelled, and how a Multica run directory or PR branch finds the Paseo workspace it is in.
// Works on the fields of Paseo's plugin snapshots it needs, so it is tested without React.

export type AgentState = "needs_input" | "error" | "unread" | "running" | "idle";

export interface AgentLike {
  status: "initializing" | "idle" | "running" | "error" | "closed";
  requiresAttention: boolean;
  attentionReason: "finished" | "error" | "permission" | null;
  lastActivityAt: string;
}

// What Paseo's agent list would say: waiting on you (a permission), failed, finished and not seen
// yet, working, or idle.
export function agentState(agent: AgentLike): AgentState {
  if (agent.requiresAttention && agent.attentionReason === "permission") return "needs_input";
  if (agent.status === "error" || (agent.requiresAttention && agent.attentionReason === "error")) return "error";
  if (agent.status === "running" || agent.status === "initializing") return "running";
  if (agent.requiresAttention) return "unread";
  return "idle";
}

export const AGENT_STATE_LABEL: Record<AgentState, string> = {
  needs_input: "Needs input",
  error: "Failed",
  unread: "Unread",
  running: "Running",
  idle: "Idle",
};

const AGENT_RANK: Record<AgentState, number> = { needs_input: 0, error: 1, unread: 2, running: 3, idle: 4 };

// What needs you first, then the most recently active.
export function compareAgents(a: AgentLike, b: AgentLike): number {
  return AGENT_RANK[agentState(a)] - AGENT_RANK[agentState(b)] || b.lastActivityAt.localeCompare(a.lastActivityAt);
}

// Paseo 0.22 added "waiting": no turn running, an agent waiting on background work it started or on
// other agents. Older hosts report that as "running".
export type WorkspaceIndicator = "needs_input" | "failed" | "running" | "waiting" | "attention" | "done";

export interface WorkspaceLike {
  // Null (with `projectDisplayName`) for a workspace in no project, from Paseo 0.22.
  project: { key: string } | null;
  projectDisplayName: string | null;
  indicator: WorkspaceIndicator;
  pinnedAt: string | null;
  lastPromptAt: string | null;
  createdAt: string | null;
  name: string;
  title: string | null;
}

const WORKSPACE_RANK: Record<WorkspaceIndicator, number> = { needs_input: 0, failed: 1, attention: 2, running: 3, waiting: 3, done: 4 };

// The group a workspace is listed under: its project, or one "No project" group after every project.
export const NO_PROJECT_KEY = "multica:no-project";
export const NO_PROJECT_TITLE = "No project";

export function workspaceGroup(workspace: Pick<WorkspaceLike, "project" | "projectDisplayName">): { key: string; title: string } {
  if (!workspace.project) return { key: NO_PROJECT_KEY, title: NO_PROJECT_TITLE };
  return { key: workspace.project.key, title: workspace.projectDisplayName?.trim() || "Unnamed project" };
}

// Projects by name, the no-project group last; inside one, pinned first, then what needs you, then
// the latest prompt.
export function compareWorkspaces(a: WorkspaceLike, b: WorkspaceLike): number {
  const groupA = workspaceGroup(a);
  const groupB = workspaceGroup(b);
  return (
    Number(groupA.key === NO_PROJECT_KEY) - Number(groupB.key === NO_PROJECT_KEY) ||
    groupA.title.localeCompare(groupB.title, undefined, { sensitivity: "base" }) ||
    Number(b.pinnedAt !== null) - Number(a.pinnedAt !== null) ||
    WORKSPACE_RANK[a.indicator] - WORKSPACE_RANK[b.indicator] ||
    (b.lastPromptAt ?? b.createdAt ?? "").localeCompare(a.lastPromptAt ?? a.createdAt ?? "") ||
    workspaceTitle(a).localeCompare(workspaceTitle(b))
  );
}

// The palette role of a workspace's or agent's dot and state text. "waiting" is still in flight but
// not waiting on you, so it takes the quiet queued tone, apart from running's green and needs-input's amber.
export type StateTone = "warning" | "danger" | "success" | "queued" | "unread" | "textMuted";

export function stateTone(state: AgentState | WorkspaceIndicator): StateTone {
  if (state === "needs_input") return "warning";
  if (state === "error" || state === "failed") return "danger";
  if (state === "running") return "success";
  if (state === "waiting") return "queued";
  if (state === "unread" || state === "attention") return "unread";
  return "textMuted";
}

export function workspaceTitle(workspace: Pick<WorkspaceLike, "name" | "title">): string {
  return workspace.title?.trim() || workspace.name;
}

// The items a capped list shows: the first `limit`, or all of them once expanded.
export function capped<T>(items: readonly T[], limit: number, expanded: boolean): { shown: readonly T[]; hidden: number } {
  if (expanded || items.length <= limit) return { shown: items, hidden: 0 };
  return { shown: items.slice(0, limit), hidden: items.length - limit };
}

function trimSlash(path: string): string {
  return path.length > 1 ? path.replace(/[\\/]+$/, "") : path;
}

// True when `path` is `dir` or inside it, comparing whole path segments ("/a/b" is not inside "/a/bc").
export function isWithin(dir: string, path: string): boolean {
  if (!dir || !path) return false;
  const base = trimSlash(dir);
  const target = trimSlash(path);
  if (target === base) return true;
  const prefix = base.endsWith("/") ? base : `${base}/`;
  return target.startsWith(prefix);
}

export interface WorkspaceDir {
  key: string;
  directory: string;
  branch: string | null;
}

// The workspace a run directory is in: the deepest one containing any of the directory's spellings
// (Multica's path and the resolved one), so a checkout opened inside a bigger project wins.
export function workspaceForDir<W extends WorkspaceDir>(workspaces: readonly W[], paths: readonly (string | null | undefined)[]): W | null {
  let best: W | null = null;
  for (const workspace of workspaces) {
    if (!paths.some((path) => path && isWithin(workspace.directory, path))) continue;
    if (!best || trimSlash(workspace.directory).length > trimSlash(best.directory).length) best = workspace;
  }
  return best;
}

// Workspaces whose branch is one of the PRs' head branches.
export function workspacesOnBranches<W extends WorkspaceDir>(workspaces: readonly W[], branches: readonly (string | null | undefined)[]): W[] {
  const wanted = new Set(branches.filter((branch): branch is string => Boolean(branch)));
  return workspaces.filter((workspace) => workspace.branch !== null && wanted.has(workspace.branch));
}

export interface RunDir {
  issueId: string;
  path: string;
  rawPath: string;
  active: boolean;
}

// The tickets whose run directory is in this workspace, runs in flight first. A directory that is
// inside a deeper workspace belongs to that one instead.
export function ticketsInWorkspace(workspace: WorkspaceDir, all: readonly WorkspaceDir[], dirs: readonly RunDir[]): RunDir[] {
  return dirs
    .filter((dir) => workspaceForDir(all, [dir.path, dir.rawPath])?.key === workspace.key)
    .sort((a, b) => Number(b.active) - Number(a.active));
}
