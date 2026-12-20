// The Pull requests list: open PRs linked to Multica tickets. The ticket list (descriptions
// included) is the server's copy (issue-store.ts), then only tickets that changed since the last
// look are asked for their linked PRs and comments (two HTTP requests each). GitHub is asked once
// per 50 PRs, with aliases in one query.
//
// The first build in a process has to ask every open ticket (SWE-1465: about 800 tickets, 1,600
// requests at 2,000 tickets). It waits for that scan at most `scanBudgetMs` (3 s), newest tickets first,
// then answers with what it has (a ticket not read yet counts the PRs its description names) while
// the scan carries on; when it ends, the list is dropped from the cache and the `prs` topic tells
// the clients to ask again.
import type { RpcInput, RpcOutput } from "@getpaseo/plugin";
import type { PrListRow, prListRpc } from "../shared/contracts.ts";
import { connectionKey } from "./connection.ts";
import { issueRows } from "./issue-store.ts";
import { extractPrRefs, summarizeChecks, type PrRef, type RawCheck } from "./pr-refs.ts";
import { fetchPrs, ticketPrRefs } from "./prs.ts";
import { send } from "./watch/hub.ts";

const CACHE_MS = 60_000;
const BATCH = 50;
const PARALLEL = 8;
let scanBudgetMs = 3_000;
// A ticket whose refs couldn't be read is asked again after this, doubling up to RETRY_MAX_MS, or at
// once on a refresh or when it changes; until then builds report its error and don't wait for it.
let retryMs = 30_000;
const RETRY_MAX_MS = 10 * 60_000;
// Statuses where an agent may have opened a PR. Backlog and closed tickets are left out.
const LOOK_CLOSER = new Set(["in_progress", "in_review", "blocked", "todo"]);

export const LIST_FIELDS = `updatedAt headRefName author { login } viewerDidAuthor viewerLatestReview { state } viewerLatestReviewRequest { id }`;

interface ListTicket {
  id: string;
  identifier: string;
  title: string;
  status_category: string;
  description: string | null;
  updated_at: string;
}

export interface RawListPr {
  number: number;
  title: string;
  url: string;
  isDraft: boolean;
  state: string;
  additions: number;
  deletions: number;
  changedFiles: number;
  reviewDecision: string | null;
  mergeStateStatus: string | null;
  updatedAt: string;
  headRefName?: string;
  author: { login: string } | null;
  viewerDidAuthor: boolean;
  viewerLatestReview: { state: string } | null;
  viewerLatestReviewRequest: { id: string } | null;
  repository: { nameWithOwner: string };
  commits: { nodes: { commit: { statusCheckRollup: { contexts: { nodes: RawCheck[] } } | null } }[] };
}

// Keyed by connection and ticket, and the list per connection: each Multica instance has its own.
// Each build keeps only its connection's tickets that can still have PRs, so the map can't grow.
const refsByTicket = new Map<string, { updatedAt: string; refs: PrRef[] }>();
const cached = new Map<string, { at: number; generation: number; value: RpcOutput<typeof prListRpc> }>();
type Built = { value: RpcOutput<typeof prListRpc>; complete: boolean };
const inflight = new Map<string, { generation: number; promise: Promise<Built> }>();
// The per-ticket scan running on each connection. `answered`: a build returned before it ended.
interface Scan {
  done: boolean;
  answered: boolean;
  // Ticket id to the reason its refs couldn't be read.
  errors: Map<string, string>;
  promise: Promise<void>;
}
const scans = new Map<string, Scan>();
// Keyed like refsByTicket: the last failed read of a ticket, at its `updatedAt`.
// `retryAt` counts from the end of the scan that failed it, so a long scan can't outlast the delay
// of the tickets it read first.
const failures = new Map<string, { updatedAt: string; attempts: number; delayMs: number; retryAt: number; message: string }>();
// Bumped by every change made through the plugin. A build started before the change still answers
// the calls that wait for it, but isn't cached, so the stale list isn't served for a minute.
let generation = 0;

// At most `limit` at once; a slow item holds up only its own slot.
async function pool<T>(items: T[], limit: number, work: (item: T) => Promise<void>): Promise<void> {
  let next = 0;
  const worker = async () => {
    while (next < items.length) await work(items[next++]!);
  };
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
}

// Whether `promise` settled before `deadline` (a time from Date.now()).
async function beforeDeadline(promise: Promise<unknown>, deadline: number): Promise<boolean> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<false>((done) => (timer = setTimeout(() => done(false), Math.max(0, deadline - Date.now()))));
  try {
    return await Promise.race([promise.then(() => true), late]);
  } finally {
    clearTimeout(timer);
  }
}

// Reads the refs of `stale` (newest first) on the current connection, reusing a scan already
// running there; tickets that change meanwhile are left to the build that its end triggers.
function scanTickets(key: string, prefix: string, stale: ListTicket[]): Scan {
  const running = scans.get(key);
  if (running && !running.done) return running;
  const ordered = [...stale].sort((a, b) => (a.updated_at < b.updated_at ? 1 : a.updated_at > b.updated_at ? -1 : 0));
  const scan: Scan = { done: false, answered: false, errors: new Map(), promise: Promise.resolve() };
  scan.promise = pool(ordered, PARALLEL, async (ticket) => {
    const id = prefix + ticket.id;
    try {
      refsByTicket.set(id, { updatedAt: ticket.updated_at, refs: await ticketPrRefs(ticket.id, ticket.description ?? null) });
      failures.delete(id);
    } catch (error) {
      const message = (error as Error).message;
      const before = failures.get(id);
      const attempts = before && before.updatedAt === ticket.updated_at ? before.attempts + 1 : 1;
      failures.set(id, { updatedAt: ticket.updated_at, attempts, delayMs: Math.min(retryMs * 2 ** (attempts - 1), RETRY_MAX_MS), retryAt: Infinity, message });
      scan.errors.set(ticket.id, message);
    }
  }).finally(() => {
    const now = Date.now();
    for (const id of scan.errors.keys()) {
      const failure = failures.get(prefix + id);
      if (failure) failure.retryAt = now + failure.delayMs;
    }
    scan.done = true;
    if (scans.get(key) === scan) scans.delete(key);
    if (scan.answered) {
      cached.delete(key);
      send(key, { topics: ["prs"] });
    }
  });
  scans.set(key, scan);
  return scan;
}

export function refKey(ref: PrRef): string {
  return `${ref.owner}/${ref.name}#${ref.number}`.toLowerCase();
}

export function toRow(ticket: Pick<ListTicket, "id" | "identifier" | "title">, pr: RawListPr): PrListRow {
  const checks = summarizeChecks(pr.commits.nodes[0]?.commit.statusCheckRollup?.contexts.nodes ?? []);
  return {
    issueId: ticket.id,
    identifier: ticket.identifier,
    ticketTitle: ticket.title,
    repo: pr.repository.nameWithOwner,
    number: pr.number,
    title: pr.title,
    url: pr.url,
    author: pr.author?.login ?? "ghost",
    isDraft: pr.isDraft,
    additions: pr.additions,
    deletions: pr.deletions,
    changedFiles: pr.changedFiles,
    checks: { passed: checks.passed, skipped: checks.skipped, failed: checks.failed, pending: checks.pending },
    reviewDecision: pr.reviewDecision || null,
    viewerReview: pr.viewerLatestReview?.state ?? null,
    viewerIsAuthor: pr.viewerDidAuthor,
    reviewRequested: pr.viewerLatestReviewRequest !== null,
    mergeStateStatus: pr.mergeStateStatus,
    updatedAt: pr.updatedAt,
    ...(pr.headRefName ? { branch: pr.headRefName } : {}),
  };
}

async function build(refresh: boolean): Promise<Built> {
  const errors: string[] = [];
  const tickets = ((await issueRows()) as unknown as ListTicket[]).filter(
    (ticket) => ticket.status_category !== "done" && ticket.status_category !== "cancelled",
  );
  const refs = new Map<string, { ref: PrRef; tickets: ListTicket[] }>();
  const add = (ticket: ListTicket, ref: PrRef) => {
    const key = refKey(ref);
    const entry = refs.get(key) ?? { ref, tickets: [] };
    if (!entry.tickets.includes(ticket)) entry.tickets.push(ticket);
    refs.set(key, entry);
  };
  const closer = tickets.filter((ticket) => LOOK_CLOSER.has(ticket.status_category));
  const key = connectionKey();
  const prefix = `${key}:`;
  const keep = new Set(closer.map((ticket) => prefix + ticket.id));
  for (const ref of refsByTicket.keys()) if (ref.startsWith(prefix) && !keep.has(ref)) refsByTicket.delete(ref);
  for (const ref of failures.keys()) if (ref.startsWith(prefix) && !keep.has(ref)) failures.delete(ref);
  // A ticket that failed and hasn't changed waits for its retry time, so the build that a scan's end
  // triggers doesn't read it again at once (and end with another `prs`, and so on).
  const waiting = (ticket: ListTicket) => {
    const failure = failures.get(prefix + ticket.id);
    return !refresh && failure !== undefined && failure.updatedAt === ticket.updated_at && Date.now() < failure.retryAt;
  };
  // Until every open ticket's refs are current, or the budget runs out. A scan already running may
  // have missed tickets changed since it started, so whatever is still stale gets another.
  const deadline = Date.now() + scanBudgetMs;
  const failed = new Map<string, string>();
  let complete = true;
  for (;;) {
    const stale = closer.filter((ticket) => !failed.has(ticket.id) && !waiting(ticket) && refsByTicket.get(prefix + ticket.id)?.updatedAt !== ticket.updated_at);
    if (stale.length === 0) break;
    const scan = scanTickets(key, prefix, stale);
    const ended = await beforeDeadline(scan.promise, deadline);
    for (const [id, message] of scan.errors) failed.set(id, message);
    if (!ended) {
      scan.answered = true;
      complete = false;
      break;
    }
  }
  for (const ticket of closer) {
    const failure = failures.get(prefix + ticket.id);
    if (failure && failure.updatedAt === ticket.updated_at && refsByTicket.get(prefix + ticket.id)?.updatedAt !== ticket.updated_at) errors.push(`${ticket.identifier}: ${failure.message}`);
  }
  for (const ticket of tickets) {
    const found = LOOK_CLOSER.has(ticket.status_category) ? (refsByTicket.get(prefix + ticket.id)?.refs ?? extractPrRefs([ticket.description])) : extractPrRefs([ticket.description]);
    for (const ref of found) add(ticket, ref);
  }
  const entries = [...refs.values()];
  const rows: PrListRow[] = [];
  for (let i = 0; i < entries.length; i += BATCH) {
    const slice = entries.slice(i, i + BATCH);
    try {
      const prs = await fetchPrs<RawListPr>(slice.map((entry) => entry.ref), LIST_FIELDS);
      prs.forEach((pr, j) => {
        if (!pr || pr.state !== "OPEN") return;
        for (const ticket of slice[j].tickets) rows.push(toRow(ticket, pr));
      });
    } catch (error) {
      errors.push((error as Error).message);
    }
  }
  return { value: { rows, errors, fetchedAt: new Date().toISOString() }, complete };
}

export async function getPrList({ refresh }: RpcInput<typeof prListRpc>): Promise<RpcOutput<typeof prListRpc>> {
  const key = connectionKey();
  const hit = cached.get(key);
  if (!refresh && hit && hit.generation === generation && Date.now() - hit.at < CACHE_MS) return hit.value;
  let running = inflight.get(key);
  if (!running || running.generation !== generation) {
    const started = generation;
    const promise = build(refresh === true).finally(() => {
      if (inflight.get(key)?.promise === promise) inflight.delete(key);
    });
    running = { generation: started, promise };
    inflight.set(key, running);
  }
  const { value, complete } = await running.promise;
  // A list answered before the scan ended isn't cached: the scan's end asks the clients again.
  if (complete && running.generation === generation) cached.set(key, { at: Date.now(), generation: running.generation, value });
  return value;
}

// After a change made through the plugin, the next read on every connection goes back to GitHub:
// the PRs live on GitHub, which every connection's list shows.
export function forgetPrList() {
  generation += 1;
  cached.clear();
}

// For tests: how long a build waits for the per-ticket scan.
export function setScanBudget(ms: number): void {
  scanBudgetMs = ms;
}

// For tests: the first wait before a failed ticket is read again.
export function setRetryDelay(ms: number): void {
  retryMs = ms;
}

// For tests: whether the current connection has a scan running, and a promise for its end.
export function scanRunning(): Promise<void> | null {
  return scans.get(connectionKey())?.promise ?? null;
}

// For tests: how many tickets' refs are remembered.
export function rememberedRefs(): number {
  return refsByTicket.size;
}
