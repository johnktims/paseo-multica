// The workspace's tickets, kept in the plugin server per connection (issue #128), so the board, the
// Working list, the inbox's ticket facts, Agents and the pull request list read memory instead of
// starting `multica issue list` once per 100 tickets on every read.
//
// - Loading: GET /api/issues (the route `multica issue list` calls), 100 a page, the pages after
//   the first in parallel; the CLI's pages when the route fails (an older server).
// - Keeping it current: the watcher's poll lists the tickets updated since its last poll (it did
//   that already, for the live topics) and patches them in (`patchIssues`). A read whose store
//   hasn't been patched for SYNC_MS asks for that window itself first (one request), and the
//   plugin's own writes mark it so (`touchIssues`), so a write is never read back stale.
// - Deletions and anything a window can miss (more than a page changed at once): a full list again
//   after FULL_MS, in the background while the old list is served, announced as the `issues`
//   topic when it differs.
// Concurrent reads share one load. The names cards show (people, agents' emojis, projects) are
// cached for NAMES_MS and refreshed in the background after that; the active runs come from the
// watcher's last poll when it is recent, else one GET /api/agent-task-snapshot.
import type { RawRun } from "./agents.ts";
import { multicaApi } from "./api.ts";
import { runMultica } from "./cli.ts";
import { connectionKey, logOnce, perConnection } from "./connection.ts";
import { emojiAvatar } from "../shared/inbox-text.ts";
import { listIssues, projectInfo, type ProjectInfo, type RawIssue } from "./issues.ts";
import { loadRuns } from "./task-snapshot.ts";
import type { RawProject } from "./tree.ts";
import { send } from "./watch/hub.ts";

export const PAGE_SIZE = 100;
const PARALLEL_PAGES = 4;
// A store not patched by a poll for this long asks for the changes itself before answering.
export const SYNC_MS = 20_000;
// The whole list again after this long (in the background), for deletions.
export const FULL_MS = 5 * 60_000;
// The window starts this long before the last sync: clock skew between here and the server.
export const WINDOW_OVERLAP_MS = 2 * 60_000;
const WINDOW_LOOKAHEAD_MS = 10 * 60_000;
const NAMES_MS = 60_000;
// The watcher polls every 10 s while someone watches; runs older than this are asked for again.
const RUNS_MS = 12_000;

export type ApiGet = (path: string) => Promise<unknown>;
export type Cli = (args: string[]) => Promise<unknown>;

const listUnavailable = logOnce("GET /api/issues unavailable, listing tickets with the CLI");

interface Entry {
  rows: Map<string, RawIssue>;
  // Ids in list order (the server's: board position).
  order: string[];
  fullAt: number;
  syncedAt: number;
  // Bumped by every change, so a read can tell whether a reload changed anything.
  version: number;
  loading: Promise<void> | null;
  syncing: Promise<void> | null;
}

export interface StoreDeps {
  get: ApiGet;
  cli: Cli;
  now: () => number;
  // Told when a background reload changed a connection's list (the live `issues` topic).
  changed: (key: string) => void;
}

// One store per connection key. `deps` are swappable for the tests.
export class IssueStore {
  private readonly entries = new Map<string, Entry>();
  private readonly deps: StoreDeps;
  constructor(deps: StoreDeps) {
    this.deps = deps;
  }

  private entry(key: string): Entry {
    let entry = this.entries.get(key);
    if (!entry) this.entries.set(key, (entry = { rows: new Map(), order: [], fullAt: 0, syncedAt: 0, version: 0, loading: null, syncing: null }));
    return entry;
  }

  // Every ticket, in list order. Waits only for the first load (and for a window when the store
  // fell behind); a due full reload runs in the background. `fresh` (a pull to refresh) waits for a
  // full reload.
  async rows(key: string, options: { fresh?: boolean } = {}): Promise<RawIssue[]> {
    const entry = this.entry(key);
    const now = this.deps.now();
    if (entry.fullAt === 0 || options.fresh) await this.reload(key);
    else {
      if (now - entry.fullAt > FULL_MS) void this.reload(key, true).catch(() => {});
      if (now - entry.syncedAt > SYNC_MS) await this.sync(key);
    }
    return entry.order.map((id) => entry.rows.get(id)!).filter(Boolean);
  }

  // The row of one ticket, if the store has it (no request).
  peek(key: string, id: string): RawIssue | undefined {
    return this.entries.get(key)?.rows.get(id);
  }

  loaded(key: string): boolean {
    return (this.entries.get(key)?.fullAt ?? 0) > 0;
  }

  version(key: string): number {
    return this.entries.get(key)?.version ?? 0;
  }

  // A full list. Concurrent callers share it; `announce` tells the clients when it changed.
  reload(key: string, announce = false): Promise<void> {
    const entry = this.entry(key);
    if (entry.loading) return entry.loading;
    const started = this.deps.now();
    entry.loading = (async () => {
      try {
        const issues = await listAll(this.deps.get, this.deps.cli);
        const before = entry.version;
        const changed = replaceAll(entry, issues);
        entry.fullAt = started;
        entry.syncedAt = Math.max(entry.syncedAt, started);
        if (changed) entry.version = before + 1;
        if (changed && announce) this.deps.changed(key);
      } finally {
        entry.loading = null;
      }
    })();
    return entry.loading;
  }

  // The tickets updated since the last sync (one request), patched in.
  sync(key: string): Promise<void> {
    const entry = this.entry(key);
    if (entry.loading) return entry.loading;
    if (entry.syncing) return entry.syncing;
    const started = this.deps.now();
    entry.syncing = (async () => {
      try {
        const window = await updatedWindow(this.deps.get, this.deps.cli, entry.syncedAt || started, started);
        if (window.complete) this.patch(key, window.issues, started);
        else await this.reload(key);
      } finally {
        entry.syncing = null;
      }
    })();
    return entry.syncing;
  }

  // Rows the watcher saw change (full rows, from its update window). Ignored until the first full
  // load: until then there is nothing to keep current. `complete` false (the window was cut at a
  // page) leaves the store due for a full reload.
  patch(key: string, issues: RawIssue[], at: number, complete = true): boolean {
    const entry = this.entries.get(key);
    if (!entry || entry.fullAt === 0) return false;
    let changed = false;
    for (const issue of issues) {
      const current = entry.rows.get(issue.id);
      if (current && sameRow(current, issue)) continue;
      entry.rows.set(issue.id, issue);
      if (!current) entry.order.push(issue.id);
      changed = true;
    }
    if (changed) {
      sortByPosition(entry);
      entry.version += 1;
    }
    if (complete) entry.syncedAt = Math.max(entry.syncedAt, at);
    else entry.fullAt = 0;
    return changed;
  }

  // After a write through the plugin: the next read asks for the window first.
  touch(key: string): void {
    const entry = this.entries.get(key);
    if (entry) entry.syncedAt = 0;
  }

  forget(key: string): void {
    this.entries.delete(key);
  }
}

function sameRow(a: RawIssue, b: RawIssue): boolean {
  return a.updated_at === b.updated_at && JSON.stringify(a) === JSON.stringify(b);
}

function replaceAll(entry: Entry, issues: RawIssue[]): boolean {
  const next = new Map<string, RawIssue>();
  const order: string[] = [];
  for (const issue of issues) {
    if (next.has(issue.id)) continue;
    next.set(issue.id, issue);
    order.push(issue.id);
  }
  const changed = order.length !== entry.order.length || order.some((id, index) => entry.order[index] !== id || !sameRow(entry.rows.get(id) ?? ({} as RawIssue), next.get(id)!));
  // Unchanged rows keep their object, so cards built from them stay equal.
  for (const id of order) {
    const current = entry.rows.get(id);
    if (current && sameRow(current, next.get(id)!)) next.set(id, current);
  }
  entry.rows = next;
  entry.order = order;
  return changed;
}

// The server lists tickets by board position; a patched ticket goes where its position says.
function sortByPosition(entry: Entry) {
  const index = new Map(entry.order.map((id, i) => [id, i]));
  const position = (id: string) => {
    const value = (entry.rows.get(id) as { position?: unknown } | undefined)?.position;
    return typeof value === "number" ? value : Number.POSITIVE_INFINITY;
  };
  entry.order.sort((a, b) => position(a) - position(b) || index.get(a)! - index.get(b)!);
}

// GET /api/issues, page by page (the first, then the rest in parallel); the CLI if that fails.
export async function listAll(get: ApiGet, cli: Cli): Promise<RawIssue[]> {
  let first: { issues: RawIssue[]; total: number };
  try {
    first = pageOf(await get(`/api/issues?limit=${PAGE_SIZE}&offset=0`));
    listUnavailable.ok();
  } catch (error) {
    listUnavailable.fail((error as Error).message);
    return listIssues(cli, null);
  }
  const offsets: number[] = [];
  for (let offset = PAGE_SIZE; offset < first.total; offset += PAGE_SIZE) offsets.push(offset);
  const pages: RawIssue[][] = [first.issues];
  for (let i = 0; i < offsets.length; i += PARALLEL_PAGES) {
    const batch = await Promise.all(offsets.slice(i, i + PARALLEL_PAGES).map(async (offset) => pageOf(await get(`/api/issues?limit=${PAGE_SIZE}&offset=${offset}`)).issues));
    pages.push(...batch);
  }
  return pages.flat();
}

function pageOf(body: unknown): { issues: RawIssue[]; total: number } {
  const page = body as { issues?: unknown; total?: unknown } | null;
  if (!Array.isArray(page?.issues)) throw new Error("GET /api/issues: unexpected response shape");
  return { issues: page.issues as RawIssue[], total: typeof page.total === "number" ? page.total : page.issues.length };
}

export interface UpdatedWindow {
  issues: RawIssue[];
  // False when the window held more than one page: some updates weren't returned.
  complete: boolean;
}

// The tickets updated from (since - overlap) up to a little after `now`: the window the CLI's
// `issue list --updated-since/--updated-until` asks for (date_field=updated_at). Full rows.
export async function updatedWindow(get: ApiGet, cli: Cli, since: number, now: number): Promise<UpdatedWindow> {
  const start = new Date(since - WINDOW_OVERLAP_MS).toISOString();
  const end = new Date(now + WINDOW_LOOKAHEAD_MS).toISOString();
  try {
    const page = pageOf(await get(`/api/issues?limit=${PAGE_SIZE}&offset=0&date_field=updated_at&date_start=${encodeURIComponent(start)}&date_end=${encodeURIComponent(end)}`));
    return { issues: page.issues, complete: page.total <= page.issues.length };
  } catch {
    const page = (await cli(["issue", "list", "--updated-since", start, "--updated-until", end, "--limit", String(PAGE_SIZE)])) as { issues?: RawIssue[]; has_more?: boolean } | null;
    return { issues: page?.issues ?? [], complete: !page?.has_more };
  }
}

// ---- names and runs ------------------------------------------------------------------------------

export interface RawAgentRow {
  id: string;
  name: string;
  owner_id?: string | null;
  avatar_url?: string | null;
  runtime_id?: string;
  [field: string]: unknown;
}

export interface Names {
  agents: RawAgentRow[];
  // Agents' and members' names by id (a member by member id and by user id).
  people: Map<string, string>;
  emojis: Map<string, string>;
  projects: Map<string, ProjectInfo>;
}

interface Timed<T> {
  at: number;
  value: Promise<T>;
}

const namesCache = perConnection<Timed<Names>>();

async function loadNames(cli: Cli): Promise<Names> {
  const [agents, members, projects] = await Promise.all([
    cli(["agent", "list"]) as Promise<RawAgentRow[]>,
    (cli(["workspace", "member", "list"]) as Promise<{ id: string; user_id: string; name: string }[]>).catch(() => []),
    (cli(["project", "list"]) as Promise<RawProject[]>).then(projectInfo, () => new Map<string, ProjectInfo>()),
  ]);
  const people = new Map<string, string>();
  const emojis = new Map<string, string>();
  for (const agent of agents ?? []) {
    people.set(agent.id, agent.name);
    const emoji = emojiAvatar(agent.avatar_url);
    if (emoji) emojis.set(agent.id, emoji);
  }
  for (const member of members ?? []) {
    people.set(member.id, member.name);
    people.set(member.user_id, member.name);
  }
  return { agents: agents ?? [], people, emojis, projects };
}

// The names, at most NAMES_MS old before a refresh starts; the old ones are served meanwhile. A
// failed refresh keeps the old ones (and is tried again on the next read).
export function names(cli: Cli = runMultica, now = Date.now()): Promise<Names> {
  const cached = namesCache.get();
  if (cached && now - cached.at < NAMES_MS) return cached.value;
  const next = loadNames(cli);
  if (!cached) {
    namesCache.set({ at: now, value: next });
    next.catch(() => namesCache.clear());
    return next;
  }
  // Stale: serve the old names, swap in the new ones when they arrive.
  cached.at = now;
  next.then(
    () => namesCache.set({ at: now, value: next }),
    () => {
      cached.at = 0;
    },
  );
  return cached.value;
}

// After a change to agents or projects through the plugin.
export function forgetNames(): void {
  namesCache.clear();
}

const runsCache = perConnection<Timed<RawRun[]>>();

// The watcher's runs from its latest poll.
export function noteRuns(runs: RawRun[], now = Date.now()): void {
  runsCache.set({ at: now, value: Promise.resolve(runs) });
}

// Every active run (and each agent's last), from the watcher's latest poll when it is recent, else
// one GET /api/agent-task-snapshot (shared by concurrent reads).
export function currentRuns(get: ApiGet = (path) => multicaApi("GET", path), cli: Cli = runMultica, now = Date.now()): Promise<RawRun[]> {
  const cached = runsCache.get();
  if (cached && now - cached.at < RUNS_MS) return cached.value;
  const value = loadRuns(get, cli, async () => (await names(cli)).agents).then(({ runs }) => runs);
  runsCache.set({ at: now, value });
  value.catch(() => runsCache.clear());
  return value;
}

export function forgetRuns(): void {
  runsCache.clear();
}

// ---- the plugin's store --------------------------------------------------------------------------

export const issueStore = new IssueStore({
  get: (path) => multicaApi("GET", path),
  cli: runMultica,
  now: () => Date.now(),
  changed: (key) => send(key, { topics: ["issues"] }),
});

// The current connection's tickets.
export function issueRows(options: { fresh?: boolean } = {}): Promise<RawIssue[]> {
  return issueStore.rows(connectionKey(), options);
}

// After a write through the plugin, on the current connection.
export function touchIssues(): void {
  issueStore.touch(connectionKey());
}
