import type { RpcInput, RpcOutput } from "@getpaseo/plugin";
import type { PrSummary, prActRpc, prDetailRpc, prPreviewRpc, ticketPrsRpc } from "../shared/contracts.ts";
import { runMultica } from "./cli.ts";
import { diffView } from "./diff.ts";
import { gh, graphql } from "./gh.ts";
import { displayCommand, extractPrRefs, prActionArgs, prCommentArgs, summarizeChecks, type PrRef, type RawCheck } from "./pr-refs.ts";

export const SUMMARY_FIELDS = `
  number title url isDraft state additions deletions changedFiles headRefOid reviewDecision mergeStateStatus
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

function toSummary(pr: RawPr): PrSummary {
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

function splitRepo(repo: string): PrRef & { repoValid: boolean } {
  const [owner, name] = repo.split("/");
  const valid = /^[\w.-]+$/.test(owner ?? "") && /^[\w.-]+$/.test(name ?? "");
  return { owner: owner ?? "", name: name ?? "", number: 0, repoValid: valid };
}

export async function fetchPrs<T = RawPr>(refs: PrRef[], extraFields = ""): Promise<(T | null)[]> {
  if (refs.length === 0) return [];
  // Named so the dev harness's fake gh can tell it apart; one aliased lookup per PR, in one request.
  const query = `query PrSummaries { ${refs
    .map((ref, i) => `p${i}: repository(owner: ${JSON.stringify(ref.owner)}, name: ${JSON.stringify(ref.name)}) { pullRequest(number: ${ref.number}) { ${SUMMARY_FIELDS} ${extraFields} } }`)
    .join(" ")} }`;
  const data = await graphql<Record<string, { pullRequest: T | null } | null>>(query);
  return refs.map((_, i) => data?.[`p${i}`]?.pullRequest ?? null);
}

export async function ticketPrRefs(issueId: string): Promise<PrRef[]> {
  const [issue, comments, linked] = await Promise.all([
    runMultica(["issue", "get", issueId]) as Promise<{ description: string | null }>,
    runMultica(["issue", "comment", "list", issueId]) as Promise<{ content: string }[] | null>,
    (runMultica(["issue", "pull-requests", issueId]) as Promise<{ pull_requests?: { url?: string; html_url?: string }[] }>).catch(() => ({ pull_requests: [] })),
  ]);
  const linkedUrls = (linked.pull_requests ?? []).map((pr) => pr.url ?? pr.html_url ?? null);
  return extractPrRefs([...linkedUrls, issue.description, ...(comments ?? []).map((comment) => comment.content)]);
}

export async function getTicketPrs({ issueId }: RpcInput<typeof ticketPrsRpc>): Promise<RpcOutput<typeof ticketPrsRpc>> {
  const refs = await ticketPrRefs(issueId);
  try {
    const prs = await fetchPrs(refs);
    return refs.map((ref, i) => (prs[i] ? toSummary(prs[i]) : unavailable(ref, "Not found, or gh has no access to this repo")));
  } catch (error) {
    return refs.map((ref) => unavailable(ref, (error as Error).message));
  }
}

async function loadPr(repo: string, number: number, extraFields = ""): Promise<RawPr> {
  const ref = splitRepo(repo);
  if (!ref.repoValid) throw new Error(`Not a repo: ${repo}`);
  const [pr] = await fetchPrs([{ owner: ref.owner, name: ref.name, number }], extraFields);
  if (!pr) throw new Error(`Couldn't load ${repo}#${number}`);
  return pr;
}

export async function getPrDetail({ repo, number }: RpcInput<typeof prDetailRpc>): Promise<RpcOutput<typeof prDetailRpc>> {
  const [pr, diff] = await Promise.all([
    loadPr(repo, number, `body reviews(last: 30) { nodes { author { login } state body submittedAt } } comments(last: 40) { nodes { author { login } body createdAt } }`),
    gh(["pr", "diff", String(number), "--repo", repo], 120_000),
  ]);
  const view = diffView(diff);
  const conversation = [
    ...(pr.reviews?.nodes ?? []).filter((r) => r.body || r.state !== "COMMENTED").map((r) => ({ author: r.author?.login ?? "ghost", body: r.body, at: r.submittedAt, kind: r.state.toLowerCase() })),
    ...(pr.comments?.nodes ?? []).map((c) => ({ author: c.author?.login ?? "ghost", body: c.body, at: c.createdAt, kind: "comment" })),
  ].sort((a, b) => a.at.localeCompare(b.at));
  return { summary: toSummary(pr), body: pr.body ?? "", checks: summarizeChecks(rawChecks(pr)).checks, files: view.files, truncated: view.truncated, conversation };
}

async function actionCommand(input: RpcInput<typeof prPreviewRpc>): Promise<string[]> {
  const summary = toSummary(await loadPr(input.repo, input.number));
  if (input.action === "comment") return prCommentArgs(summary, input.inline ? { kind: "inline", ...input.inline } : { kind: "top" }, input.body);
  return prActionArgs(summary, input.action, input.body);
}

export async function previewPrAction(input: RpcInput<typeof prPreviewRpc>): Promise<RpcOutput<typeof prPreviewRpc>> {
  return { command: displayCommand(await actionCommand(input)) };
}

const DONE: Record<RpcInput<typeof prActRpc>["action"], string> = {
  approve: "Approved.",
  changes: "Changes requested.",
  admin_merge: "Merged.",
  auto_on: "Auto-merge is on.",
  auto_off: "Auto-merge is off.",
  ready: "Ready for review.",
  to_draft: "Converted to draft.",
  comment: "Comment posted.",
};

export async function runPrAction(input: RpcInput<typeof prActRpc>): Promise<RpcOutput<typeof prActRpc>> {
  await gh(await actionCommand(input), 120_000);
  return { message: DONE[input.action] };
}
