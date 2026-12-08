// Where Multica's agents work on this host (issue #63): a run's `work_dir`, offered only when the
// run's runtime belongs to this host's Multica daemon, and only after the path checks out on disk.
// The client matches these directories to Paseo workspaces that already exist; nothing here runs a
// command or creates anything.
import { realpath, stat } from "node:fs/promises";
import { isAbsolute } from "node:path";
import type { RpcInput, RpcOutput } from "@getpaseo/plugin";
import type { runWorkDirsRpc, ticketWorkDirRpc } from "../shared/contracts.ts";
import type { RawRun } from "./agents.ts";
import { isActiveRun } from "./agents.ts";
import { multicaApi } from "./api.ts";
import { runMultica } from "./cli.ts";
import { perConnection } from "./connection.ts";
import { loadRuns } from "./task-snapshot.ts";

export interface RawRunWithDir extends RawRun {
  work_dir?: string | null;
  runtime_id?: string | null;
}

// `multica daemon status --output json`: the local daemon and, per workspace, its runtime ids.
export interface RawDaemonStatus {
  status?: string;
  daemon_id?: string;
  workspaces?: { id?: string; runtimes?: unknown[] }[] | null;
}

export function localRuntimeIds(status: RawDaemonStatus | null): Set<string> {
  const ids = new Set<string>();
  for (const workspace of status?.workspaces ?? []) {
    for (const runtime of workspace.runtimes ?? []) if (typeof runtime === "string" && runtime) ids.add(runtime);
  }
  return ids;
}

export type DirCheck = { ok: true; path: string } | { ok: false; reason: string };

export interface DirFs {
  realpath(path: string): Promise<string>;
  isDirectory(path: string): Promise<boolean>;
}

const nodeFs: DirFs = {
  realpath: (path) => realpath(path),
  isDirectory: async (path) => (await stat(path)).isDirectory(),
};

// A directory the client may use as a terminal's working directory: absolute, existing, a
// directory, and absolute again after symlinks are resolved. Anything else is refused with a reason.
export async function checkDir(path: unknown, fs: DirFs = nodeFs): Promise<DirCheck> {
  if (typeof path !== "string" || !path || /[\0\n\r]/.test(path) || !isAbsolute(path)) return { ok: false, reason: "The run has no usable working directory" };
  let real: string;
  try {
    real = await fs.realpath(path);
  } catch {
    return { ok: false, reason: "The run's directory no longer exists" };
  }
  if (!isAbsolute(real)) return { ok: false, reason: "The run's directory no longer exists" };
  try {
    if (!(await fs.isDirectory(real))) return { ok: false, reason: "The run's directory is not a directory" };
  } catch {
    return { ok: false, reason: "The run's directory no longer exists" };
  }
  return { ok: true, path: real };
}

const newestFirst = (a: RawRunWithDir, b: RawRunWithDir) => (b.started_at ?? b.created_at ?? "").localeCompare(a.started_at ?? a.created_at ?? "");

// The run whose directory a ticket links to: the newest run with a directory, preferring one in
// flight. Null with a reason when there is none, or it ran on another machine.
export function pickRun(runs: readonly RawRunWithDir[], local: ReadonlySet<string>): { run: RawRunWithDir } | { run: null; reason: string } {
  const withDir = runs.filter((run) => typeof run.work_dir === "string" && run.work_dir).sort(newestFirst);
  if (withDir.length === 0) return { run: null, reason: "No run of this ticket has a working directory" };
  const here = withDir.filter((run) => run.runtime_id && local.has(run.runtime_id));
  if (here.length === 0) return { run: null, reason: "This ticket's runs ran on another machine" };
  return { run: here.find((run) => isActiveRun(run.status)) ?? here[0]! };
}

// Per connection, briefly: every ticket page and the navigation ask.
const LOCAL_TTL_MS = 30_000;
const localCache = perConnection<{ at: number; ids: Promise<Set<string>> }>();

export function localRuntimes(): Promise<Set<string>> {
  const cached = localCache.get();
  if (cached && Date.now() - cached.at < LOCAL_TTL_MS) return cached.ids;
  // A host without a running Multica daemon has no local runtimes: nothing is offered.
  const ids = (runMultica(["daemon", "status"]) as Promise<RawDaemonStatus | null>).then(localRuntimeIds, () => new Set<string>());
  localCache.set({ at: Date.now(), ids });
  return ids;
}

export async function getTicketWorkDir({ issueId }: RpcInput<typeof ticketWorkDirRpc>, fs: DirFs = nodeFs): Promise<RpcOutput<typeof ticketWorkDirRpc>> {
  const [runs, local] = await Promise.all([runMultica(["issue", "runs", issueId]) as Promise<RawRunWithDir[] | null>, localRuntimes()]);
  const picked = pickRun(runs ?? [], local);
  if (!picked.run) return { path: null, rawPath: null, runId: null, active: false, reason: picked.reason };
  const checked = await checkDir(picked.run.work_dir, fs);
  if (!checked.ok) return { path: null, rawPath: null, runId: picked.run.id, active: false, reason: checked.reason };
  return { path: checked.path, rawPath: picked.run.work_dir ?? null, runId: picked.run.id, active: isActiveRun(picked.run.status), reason: null };
}

const MAX_DIRS = 50;

// The directories of the workspace's recent runs on this host (the task snapshot: every run in
// flight and each agent's latest finished one), newest per ticket, that still exist.
export async function getRunWorkDirs(_input: RpcInput<typeof runWorkDirsRpc>, fs: DirFs = nodeFs): Promise<RpcOutput<typeof runWorkDirsRpc>> {
  const [{ runs }, local] = await Promise.all([
    loadRuns((path) => multicaApi("GET", path), runMultica, () => runMultica(["agent", "list"]) as Promise<{ id: string }[]>),
    localRuntimes(),
  ]);
  const seen = new Set<string>();
  const picked: RawRunWithDir[] = [];
  for (const run of ([...runs] as RawRunWithDir[]).sort(newestFirst)) {
    if (!run.issue_id || seen.has(run.issue_id) || !run.work_dir || !run.runtime_id || !local.has(run.runtime_id)) continue;
    seen.add(run.issue_id);
    picked.push(run);
    if (picked.length >= MAX_DIRS) break;
  }
  const checked = await Promise.all(picked.map((run) => checkDir(run.work_dir, fs)));
  return picked.flatMap((run, index) => {
    const result = checked[index]!;
    return result.ok ? [{ issueId: run.issue_id!, path: result.path, rawPath: run.work_dir!, active: isActiveRun(run.status) }] : [];
  });
}
