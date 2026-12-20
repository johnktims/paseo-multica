import { rememberEnds } from "./inbox-events.ts";
import type { RpcInput, RpcOutput } from "@getpaseo/plugin";
import type { PrSummary, ticketPrsRpc } from "../shared/contracts.ts";
import { ApiError, multicaApi } from "./api.ts";
import { runMultica } from "./cli.ts";
import { connectionKey } from "./connection.ts";
import { graphql } from "./gh.ts";
import { extractPrRefs, summarizeChecks, type PrRef, type RawCheck } from "./pr-refs.ts";

export const SUMMARY_FIELDS = `
  number title url isDraft state additions deletions changedFiles headRefOid headRefName reviewDecision mergeStateStatus
  viewerCanMergeAsAdmin viewerCanEnableAutoMerge viewerCanDisableAutoMerge
  autoMergeRequest { mergeMethod }
  repository { nameWithOwner viewerDefaultMergeMethod }
  commits(last: 1) { nodes { commit { statusCheckRollup { contexts(first: 100) { nodes {
    __typename
    ... on CheckRun { name status conclusion detailsUrl }
    ... on StatusContext { context state targetUrl }
  } } } } } }`;

export interface RawPr {
  number: number;
  title: string;
  url: string;
  isDraft: boolean;
  state: string;
  additions: number;
  deletions: number;
  changedFiles: number;
  headRefOid: string;
  headRefName?: string | null;
  reviewDecision: string | null;
  mergeStateStatus: string | null;
  viewerCanMergeAsAdmin: boolean;
  viewerCanEnableAutoMerge: boolean;
  viewerCanDisableAutoMerge: boolean;
  autoMergeRequest: { mergeMethod: string } | null;
  repository: { nameWithOwner: string; viewerDefaultMergeMethod: string };
  commits: { nodes: { commit: { statusCheckRollup: { contexts: { nodes: RawCheck[] } } | null } }[] };
  body?: string;
  reviews?: { nodes: { author: { login: string } | null; state: string; body: string; submittedAt: string }[] };
  comments?: { nodes: { author: { login: string } | null; body: string; createdAt: string }[] };
}

function rawChecks(pr: RawPr): RawCheck[] {
  return pr.commits.nodes[0]?.commit.statusCheckRollup?.contexts.nodes ?? [];
}

export function toSummary(pr: RawPr): PrSummary {
  const { passed, skipped, failed, pending } = summarizeChecks(rawChecks(pr));
  return {
    repo: pr.repository.nameWithOwner,
    number: pr.number,
    title: pr.title,
    url: pr.url,
    state: pr.state,
    isDraft: pr.isDraft,
    additions: pr.additions,
    deletions: pr.deletions,
    changedFiles: pr.changedFiles,
    reviewDecision: pr.reviewDecision || null,
    mergeStateStatus: pr.mergeStateStatus,
    checks: { passed, skipped, failed, pending },
    canAdminMerge: pr.viewerCanMergeAsAdmin,
    canEnableAutoMerge: pr.viewerCanEnableAutoMerge,
    canDisableAutoMerge: pr.viewerCanDisableAutoMerge,
    autoMergeOn: pr.autoMergeRequest !== null,
    mergeMethod: (pr.autoMergeRequest?.mergeMethod ?? pr.repository.viewerDefaultMergeMethod ?? "SQUASH").toLowerCase(),
    headSha: pr.headRefOid,
    headBranch: pr.headRefName ?? null,
    error: null,
  };
}

function unavailable(ref: PrRef, message: string): PrSummary {
  return {
    repo: `${ref.owner}/${ref.name}`, number: ref.number, title: "Couldn't load this PR", url: `https://github.com/${ref.owner}/${ref.name}/pull/${ref.number}`,
    state: "UNKNOWN", isDraft: false, additions: 0, deletions: 0, changedFiles: 0, reviewDecision: null, mergeStateStatus: null,
    checks: { passed: 0, skipped: 0, failed: 0, pending: 0 }, canAdminMerge: false, canEnableAutoMerge: false, canDisableAutoMerge: false,
    autoMergeOn: false, mergeMethod: "squash", headSha: "", error: message,
  };
}

export async function fetchPrs<T = RawPr>(refs: PrRef[], extraFields = ""): Promise<(T | null)[]> {
  if (refs.length === 0) return [];
  // Named so the dev harness's fake gh can tell it apart; one aliased lookup per PR, in one request.
  // Owner, name and number go as variables, so nothing from a ticket is pasted into the query.
  const variables: Record<string, string | number> = {};
  const declared: string[] = [];
  const lookups = refs.map((ref, i) => {
    Object.assign(variables, { [`o${i}`]: ref.owner, [`r${i}`]: ref.name, [`n${i}`]: ref.number });
    declared.push(`$o${i}: String!, $r${i}: String!, $n${i}: Int!`);
    return `p${i}: repository(owner: $o${i}, name: $r${i}) { pullRequest(number: $n${i}) { ${SUMMARY_FIELDS} ${extraFields} } }`;
  });
  const query = `query PrSummaries(${declared.join(", ")}) { ${lookups.join(" ")} }`;
  const data = await graphql<Record<string, { pullRequest: T | null } | null>>(query, variables);
  return refs.map((_, i) => data?.[`p${i}`]?.pullRequest ?? null);
}

// A ticket's comments and linked PRs over HTTP (the routes `multica issue comment list` and `issue
// pull-requests` call), with the CLI as the fallback; a connection whose server refuses the routes
// goes straight to the CLI after the first refusal.
const cliOnly = new Set<string>();

async function readTicket<T>(path: string, cli: string[]): Promise<T> {
  const key = connectionKey();
  if (!cliOnly.has(key)) {
    try {
      return (await multicaApi("GET", path)) as T;
    } catch (error) {
      if (error instanceof ApiError && (error.status === 404 || error.status === 405)) cliOnly.add(key);
      else throw error;
    }
  }
  return (await runMultica(cli)) as T;
}

// `description`: the ticket's, when the caller has it (the PR list reads the server's ticket copy),
// which saves asking for the ticket.
export async function ticketPrRefs(issueId: string, description?: string | null): Promise<PrRef[]> {
  const id = encodeURIComponent(issueId);
  // allSettled, not all: a failed read must not return while its siblings are still in flight, or a
  // caller that limits how many tickets it reads at once would start more (SWE-1465).
  const settled = await Promise.allSettled([
    description !== undefined ? description : (runMultica(["issue", "get", issueId]) as Promise<{ description: string | null }>).then((issue) => issue.description),
    readTicket<{ content: string }[] | null>(`/api/issues/${id}/comments`, ["issue", "comment", "list", issueId]),
    readTicket<{ pull_requests?: { url?: string; html_url?: string }[] }>(`/api/issues/${id}/pull-requests`, ["issue", "pull-requests", issueId]).catch(() => ({ pull_requests: [] })),
  ] as const);
  for (const result of settled) if (result.status === "rejected") throw result.reason;
  const [text, comments, linked] = settled.map((result) => (result as PromiseFulfilledResult<unknown>).value) as [
    string | null,
    { content: string }[] | null,
    { pull_requests?: { url?: string; html_url?: string }[] },
  ];
  rememberEnds(comments);
  const linkedUrls = (linked.pull_requests ?? []).map((pr) => pr.url ?? pr.html_url ?? null);
  return extractPrRefs([...linkedUrls, text, ...(comments ?? []).map((comment) => comment.content)]);
}

export async function getTicketPrs({ issueId }: RpcInput<typeof ticketPrsRpc>): Promise<RpcOutput<typeof ticketPrsRpc>> {
  return prSummaries(await ticketPrRefs(issueId));
}

// The PRs a ticket names, each summarized or marked as unavailable with the reason.
export async function prSummaries(refs: PrRef[]): Promise<PrSummary[]> {
  try {
    const prs = await fetchPrs(refs);
    return refs.map((ref, i) => (prs[i] ? toSummary(prs[i]) : unavailable(ref, "Not found, or gh has no access to this repo")));
  } catch (error) {
    return refs.map((ref) => unavailable(ref, (error as Error).message));
  }
}
