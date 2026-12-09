// The Pull requests list: open PRs linked to Multica tickets. Multica is asked once for the ticket
// list (descriptions included), then only tickets that changed since the last look are asked for
// their linked PRs and comments. GitHub is asked once per 50 PRs, with aliases in one query.
import type { RpcInput, RpcOutput } from "@getpaseo/plugin";
import type { PrListRow, prListRpc } from "../shared/contracts.ts";
import { runMultica } from "./cli.ts";
import { connectionKey } from "./connection.ts";
import { listIssues } from "./issues.ts";
import { extractPrRefs, summarizeChecks, type PrRef, type RawCheck } from "./pr-refs.ts";
import { fetchPrs, ticketPrRefs } from "./prs.ts";

const CACHE_MS = 60_000;
const BATCH = 50;
const PARALLEL = 6;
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
const inflight = new Map<string, { generation: number; promise: Promise<RpcOutput<typeof prListRpc>> }>();
// Bumped by every change made through the plugin. A build started before the change still answers
// the calls that wait for it, but isn't cached, so the stale list isn't served for a minute.
let generation = 0;

async function inBatches<T, R>(items: T[], size: number, work: (item: T) => Promise<R>): Promise<R[]> {
  const out: R[] = [];
  for (let i = 0; i < items.length; i += size) out.push(...(await Promise.all(items.slice(i, i + size).map(work))));
  return out;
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

async function build(): Promise<RpcOutput<typeof prListRpc>> {
  const errors: string[] = [];
  const tickets = ((await listIssues(runMultica, null, "id,identifier,title,status_category,description,updated_at")) as unknown as ListTicket[]).filter(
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
  const prefix = `${connectionKey()}:`;
  const keep = new Set(closer.map((ticket) => prefix + ticket.id));
  for (const key of refsByTicket.keys()) if (key.startsWith(prefix) && !keep.has(key)) refsByTicket.delete(key);
  await inBatches(closer, PARALLEL, async (ticket) => {
    const known = refsByTicket.get(prefix + ticket.id);
    if (known && known.updatedAt === ticket.updated_at) return;
    try {
      refsByTicket.set(prefix + ticket.id, { updatedAt: ticket.updated_at, refs: await ticketPrRefs(ticket.id) });
    } catch (error) {
      errors.push(`${ticket.identifier}: ${(error as Error).message}`);
    }
  });
  for (const ticket of tickets) {
    const found = LOOK_CLOSER.has(ticket.status_category) ? (refsByTicket.get(`${connectionKey()}:${ticket.id}`)?.refs ?? extractPrRefs([ticket.description])) : extractPrRefs([ticket.description]);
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
  return { rows, errors, fetchedAt: new Date().toISOString() };
}

export async function getPrList({ refresh }: RpcInput<typeof prListRpc>): Promise<RpcOutput<typeof prListRpc>> {
  const key = connectionKey();
  const hit = cached.get(key);
  if (!refresh && hit && hit.generation === generation && Date.now() - hit.at < CACHE_MS) return hit.value;
  let running = inflight.get(key);
  if (!running || running.generation !== generation) {
    const started = generation;
    const promise = build().finally(() => {
      if (inflight.get(key)?.promise === promise) inflight.delete(key);
    });
    running = { generation: started, promise };
    inflight.set(key, running);
  }
  const value = await running.promise;
  if (running.generation === generation) cached.set(key, { at: Date.now(), generation: running.generation, value });
  return value;
}

// After a change made through the plugin, the next read on every connection goes back to GitHub:
// the PRs live on GitHub, which every connection's list shows.
export function forgetPrList() {
  generation += 1;
  cached.clear();
}

// For tests: how many tickets' refs are remembered.
export function rememberedRefs(): number {
  return refsByTicket.size;
}
