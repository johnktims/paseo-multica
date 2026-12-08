// The Pull requests list: open PRs linked to Multica tickets. Multica is asked once for the ticket
// list (descriptions included), then only tickets that changed since the last look are asked for
// their linked PRs and comments. GitHub is asked once per 50 PRs, with aliases in one query.
import type { RpcInput, RpcOutput } from "@getpaseo/plugin";
import type { PrListRow, prListRpc } from "../shared/contracts.ts";
import { runMultica } from "./cli.ts";
import { connectionKey, perConnection } from "./connection.ts";
import { listIssues } from "./issues.ts";
import { extractPrRefs, summarizeChecks, type PrRef, type RawCheck } from "./pr-refs.ts";
import { fetchPrs, ticketPrRefs } from "./prs.ts";

const CACHE_MS = 60_000;
const BATCH = 50;
const PARALLEL = 6;
// Statuses where an agent may have opened a PR. Backlog and closed tickets are left out.
const LOOK_CLOSER = new Set(["in_progress", "in_review", "blocked", "todo"]);

export const LIST_FIELDS = `updatedAt author { login } viewerDidAuthor viewerLatestReview { state } viewerLatestReviewRequest { id }`;

interface ListTicket {
  id: string;
  identifier: string;
  title: string;
  status_category: string;
  description: string | null;
  updated_at: string;
}

interface RawListPr {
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
  author: { login: string } | null;
  viewerDidAuthor: boolean;
  viewerLatestReview: { state: string } | null;
  viewerLatestReviewRequest: { id: string } | null;
  repository: { nameWithOwner: string };
  commits: { nodes: { commit: { statusCheckRollup: { contexts: { nodes: RawCheck[] } } | null } }[] };
}

// Keyed by connection and ticket, and the list per connection: each Multica instance has its own.
const refsByTicket = new Map<string, { updatedAt: string; refs: PrRef[] }>();
const cached = perConnection<{ at: number; value: RpcOutput<typeof prListRpc> }>();
const inflight = perConnection<Promise<RpcOutput<typeof prListRpc>>>();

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
  await inBatches(closer, PARALLEL, async (ticket) => {
    const known = refsByTicket.get(`${connectionKey()}:${ticket.id}`);
    if (known && known.updatedAt === ticket.updated_at) return;
    try {
      refsByTicket.set(`${connectionKey()}:${ticket.id}`, { updatedAt: ticket.updated_at, refs: await ticketPrRefs(ticket.id) });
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
  const hit = cached.get();
  if (!refresh && hit && Date.now() - hit.at < CACHE_MS) return hit.value;
  let running = inflight.get();
  if (!running) {
    running = build().finally(() => inflight.clear());
    inflight.set(running);
  }
  const value = await running;
  cached.set({ at: Date.now(), value });
  return value;
}

// After a change made through the plugin, the next read goes back to GitHub.
export function forgetPrList() {
  cached.clear();
}
