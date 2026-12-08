// The PR review screen's data: one GraphQL query for everything but the patch, plus `gh pr diff`.
import type { RpcInput, RpcOutput } from "@getpaseo/plugin";
import { MERGE_METHODS, type MergeMethod, type PrPage, type prFileLinesRpc, type prOpPreviewRpc, type prOpRunRpc, type prOptionsRpc, type prPageRpc } from "../shared/contracts.ts";
import { parsePatch, trimPatch } from "../shared/pr-diff.ts";
import { gh, graphql } from "./gh.ts";
import { doneMessage, opCommands } from "./pr-commands.ts";
import { forgetPrList } from "./pr-list.ts";
import { displayCommand, summarizeChecks, type RawCheck } from "./pr-refs.ts";

// Enough for a 3,000-line diff on a phone; the client virtualises the rows.
const FILE_LINES = 5000;
const TOTAL_LINES = 20000;

export const PAGE_QUERY = `query PrPage($owner: String!, $name: String!, $number: Int!) {
  viewer { login }
  repository(owner: $owner, name: $name) {
    nameWithOwner viewerPermission viewerDefaultMergeMethod
    mergeCommitAllowed squashMergeAllowed rebaseMergeAllowed deleteBranchOnMerge autoMergeAllowed
    pullRequest(number: $number) {
      id number title body url state isDraft locked createdAt updatedAt
      author { login }
      headRefName baseRefName headRefOid
      additions deletions changedFiles
      reviewDecision mergeable mergeStateStatus
      autoMergeRequest { mergeMethod }
      viewerDidAuthor viewerCanUpdate viewerCanUpdateBranch viewerCanClose viewerCanReopen viewerCanAssign viewerCanLabel
      viewerCanMergeAsAdmin viewerCanEnableAutoMerge viewerCanDisableAutoMerge
      assignees(first: 20) { nodes { login } }
      labels(first: 30) { nodes { name color } }
      reviewRequests(first: 20) { nodes { requestedReviewer { __typename ... on User { login } ... on Team { slug organization { login } } ... on Bot { login } } } }
      latestOpinionatedReviews(first: 30) { nodes { id state author { login } } }
      reviews(last: 50) { nodes { id state body submittedAt createdAt viewerDidAuthor author { login } } }
      pending: reviews(first: 1, states: [PENDING]) { nodes { id viewerDidAuthor comments(first: 100) { totalCount } } }
      comments(last: 50) { nodes { id body createdAt author { login } } }
      reviewThreads(first: 100) { nodes {
        id path line startLine originalLine originalStartLine diffSide isResolved isOutdated
        viewerCanReply viewerCanResolve viewerCanUnresolve
        comments(first: 50) { nodes { id body createdAt diffHunk state author { login } } }
      } }
      commits(last: 1) { nodes { commit { statusCheckRollup { contexts(first: 100) { nodes {
        __typename
        ... on CheckRun { name status conclusion detailsUrl checkSuite { workflowRun { databaseId } } }
        ... on StatusContext { context state targetUrl }
      } } } } } }
    }
  }
}`;

type Login = { login: string } | null;

interface RawPage {
  viewer: { login: string };
  repository: {
    nameWithOwner: string;
    viewerPermission: string | null;
    viewerDefaultMergeMethod: string;
    mergeCommitAllowed: boolean;
    squashMergeAllowed: boolean;
    rebaseMergeAllowed: boolean;
    deleteBranchOnMerge: boolean;
    autoMergeAllowed: boolean;
    pullRequest: {
      id: string;
      number: number;
      title: string;
      body: string;
      url: string;
      state: "OPEN" | "CLOSED" | "MERGED";
      isDraft: boolean;
      locked: boolean;
      createdAt: string;
      updatedAt: string;
      author: Login;
      headRefName: string;
      baseRefName: string;
      headRefOid: string;
      additions: number;
      deletions: number;
      changedFiles: number;
      reviewDecision: string | null;
      mergeable: string;
      mergeStateStatus: string;
      autoMergeRequest: { mergeMethod: string } | null;
      viewerDidAuthor: boolean;
      viewerCanUpdate: boolean;
      viewerCanUpdateBranch: boolean;
      viewerCanClose: boolean;
      viewerCanReopen: boolean;
      viewerCanAssign: boolean;
      viewerCanLabel: boolean;
      viewerCanMergeAsAdmin: boolean;
      viewerCanEnableAutoMerge: boolean;
      viewerCanDisableAutoMerge: boolean;
      assignees: { nodes: { login: string }[] };
      labels: { nodes: { name: string; color: string }[] };
      reviewRequests: { nodes: { requestedReviewer: { __typename: string; login?: string; slug?: string; organization?: { login: string } } | null }[] };
      latestOpinionatedReviews: { nodes: { id: string; state: string; author: Login }[] };
      reviews: { nodes: { id: string; state: string; body: string; submittedAt: string | null; createdAt: string; viewerDidAuthor: boolean; author: Login }[] };
      pending: { nodes: { id: string; viewerDidAuthor: boolean; comments: { totalCount: number } }[] };
      comments: { nodes: { id: string; body: string; createdAt: string; author: Login }[] };
      reviewThreads: {
        nodes: {
          id: string;
          path: string;
          line: number | null;
          startLine: number | null;
          originalLine: number | null;
          originalStartLine: number | null;
          diffSide: "LEFT" | "RIGHT";
          isResolved: boolean;
          isOutdated: boolean;
          viewerCanReply: boolean;
          viewerCanResolve: boolean;
          viewerCanUnresolve: boolean;
          comments: { nodes: { id: string; body: string; createdAt: string; diffHunk: string; state: string; author: Login }[] };
        }[];
      };
      commits: { nodes: { commit: { statusCheckRollup: { contexts: { nodes: (RawCheck & { checkSuite?: { workflowRun: { databaseId: number } | null } | null })[] } } | null } }[] };
    } | null;
  } | null;
}

export function validRepo(repo: string): { owner: string; name: string } {
  const match = /^([\w.-]+)\/([\w.-]+)$/.exec(repo);
  if (!match) throw new Error(`Not a repo: ${repo}`);
  return { owner: match[1], name: match[2] };
}

const who = (login: Login) => login?.login ?? "ghost";

export function toPage(raw: RawPage, patch: string): PrPage {
  const repo = raw.repository;
  const pr = repo?.pullRequest;
  if (!repo || !pr) throw new Error("Not found, or gh has no access to this repo");
  const methods = MERGE_METHODS.filter((m) => ({ merge: repo.mergeCommitAllowed, squash: repo.squashMergeAllowed, rebase: repo.rebaseMergeAllowed })[m]);
  const defaultMethod = (repo.viewerDefaultMergeMethod ?? "").toLowerCase().replace("_", "") as MergeMethod;
  const rawChecks = pr.commits.nodes[0]?.commit.statusCheckRollup?.contexts.nodes ?? [];
  const summarized = summarizeChecks(rawChecks).checks;
  const pending = pr.pending.nodes.find((review) => review.viewerDidAuthor) ?? null;
  const { files, truncated } = trimPatch(parsePatch(patch), FILE_LINES, TOTAL_LINES);
  return {
    pr: {
      id: pr.id,
      repo: repo.nameWithOwner,
      number: pr.number,
      title: pr.title,
      body: pr.body ?? "",
      url: pr.url,
      state: pr.state,
      isDraft: pr.isDraft,
      locked: pr.locked,
      author: who(pr.author),
      headRef: pr.headRefName,
      baseRef: pr.baseRefName,
      headSha: pr.headRefOid,
      additions: pr.additions,
      deletions: pr.deletions,
      changedFiles: pr.changedFiles,
      reviewDecision: pr.reviewDecision || null,
      mergeable: pr.mergeable ?? "UNKNOWN",
      mergeStateStatus: pr.mergeStateStatus ?? "UNKNOWN",
      autoMergeMethod: pr.autoMergeRequest?.mergeMethod?.toLowerCase() ?? null,
      assignees: pr.assignees.nodes.map((n) => n.login),
      labels: pr.labels.nodes,
      reviewRequests: pr.reviewRequests.nodes
        .map((n) => n.requestedReviewer)
        .filter((r) => r !== null)
        .map((r) => (r.__typename === "Team" ? `${r.organization?.login}/${r.slug}` : (r.login ?? "?"))),
      createdAt: pr.createdAt,
      updatedAt: pr.updatedAt,
    },
    viewer: {
      login: raw.viewer.login,
      permission: repo.viewerPermission,
      isAuthor: pr.viewerDidAuthor,
      canAdminMerge: pr.viewerCanMergeAsAdmin,
      canEnableAutoMerge: pr.viewerCanEnableAutoMerge,
      canDisableAutoMerge: pr.viewerCanDisableAutoMerge,
      canUpdate: pr.viewerCanUpdate,
      canUpdateBranch: pr.viewerCanUpdateBranch,
      canClose: pr.viewerCanClose,
      canReopen: pr.viewerCanReopen,
      canAssign: pr.viewerCanAssign,
      canLabel: pr.viewerCanLabel,
    },
    repo: {
      mergeMethods: methods,
      defaultMethod: MERGE_METHODS.includes(defaultMethod) ? defaultMethod : (methods[0] ?? "squash"),
      deleteBranchOnMerge: repo.deleteBranchOnMerge,
      autoMergeAllowed: repo.autoMergeAllowed,
    },
    reviews: pr.reviews.nodes
      .filter((r) => r.state !== "PENDING")
      .map((r) => ({ id: r.id, author: who(r.author), state: r.state, body: r.body ?? "", at: r.submittedAt ?? r.createdAt, isViewer: r.viewerDidAuthor })),
    latestReviews: pr.latestOpinionatedReviews.nodes.map((r) => ({ id: r.id, author: who(r.author), state: r.state })),
    comments: pr.comments.nodes.map((c) => ({ id: c.id, author: who(c.author), body: c.body, at: c.createdAt })),
    threads: pr.reviewThreads.nodes.map((t) => ({
      id: t.id,
      path: t.path,
      line: t.line,
      // GitHub reports a single-line thread's own line as its start; keep start for real ranges.
      startLine: t.startLine !== null && t.startLine !== t.line ? t.startLine : null,
      originalLine: t.originalLine,
      originalStartLine: t.originalStartLine,
      side: t.diffSide,
      isResolved: t.isResolved,
      isOutdated: t.isOutdated,
      canReply: t.viewerCanReply,
      canResolve: t.viewerCanResolve,
      canUnresolve: t.viewerCanUnresolve,
      comments: t.comments.nodes.map((c) => ({ id: c.id, author: who(c.author), body: c.body, at: c.createdAt, pending: c.state === "PENDING", diffHunk: c.diffHunk ?? "" })),
    })),
    pendingReview: pending ? { id: pending.id, comments: pending.comments.totalCount } : null,
    checks: summarized.map((check, i) => ({ ...check, runId: rawChecks[i]?.checkSuite?.workflowRun?.databaseId ?? runIdFromUrl(check.url) })),
    files,
    truncated,
  };
}

export function runIdFromUrl(url: string | null): number | null {
  const match = /\/actions\/runs\/(\d+)/.exec(url ?? "");
  return match ? Number(match[1]) : null;
}

export async function loadPage(repo: string, number: number): Promise<PrPage> {
  const { owner, name } = validRepo(repo);
  const [raw, patch] = await Promise.all([
    graphql<RawPage>(PAGE_QUERY, { owner, name, number }),
    gh(["pr", "diff", String(number), "--repo", repo, "--color", "never"], 120_000),
  ]);
  return toPage(raw, patch);
}

export function getPrPage({ repo, number }: RpcInput<typeof prPageRpc>): Promise<RpcOutput<typeof prPageRpc>> {
  return loadPage(repo, number);
}

// The facts the command builder needs, without the patch.
async function loadFacts(repo: string, number: number): Promise<PrPage> {
  const { owner, name } = validRepo(repo);
  return toPage(await graphql<RawPage>(PAGE_QUERY, { owner, name, number }), "");
}

export async function previewPrOp({ repo, number, op }: RpcInput<typeof prOpPreviewRpc>): Promise<RpcOutput<typeof prOpPreviewRpc>> {
  return { commands: opCommands(await loadFacts(repo, number), op).map(displayCommand) };
}

export async function runPrOp({ repo, number, op }: RpcInput<typeof prOpRunRpc>): Promise<RpcOutput<typeof prOpRunRpc>> {
  const commands = opCommands(await loadFacts(repo, number), op);
  try {
    for (const args of commands) await gh(args, 120_000);
  } finally {
    forgetPrList();
  }
  return { message: doneMessage(op) };
}

export async function getFileLines({ repo, sha, path, start, end }: RpcInput<typeof prFileLinesRpc>): Promise<RpcOutput<typeof prFileLinesRpc>> {
  validRepo(repo);
  if (end < start) throw new Error("The range ends before it starts");
  const encoded = path.split("/").map(encodeURIComponent).join("/");
  const text = await gh(["api", `repos/${repo}/contents/${encoded}?ref=${sha}`, "-H", "Accept: application/vnd.github.raw"]);
  const lines = text.split("\n");
  if (lines.at(-1) === "") lines.pop();
  return { start, lines: lines.slice(start - 1, end) };
}

export const OPTIONS_QUERY = `query PrOptions($owner: String!, $name: String!) {
  repository(owner: $owner, name: $name) {
    assignableUsers(first: 100) { nodes { login name } }
    labels(first: 100, orderBy: {field: NAME, direction: ASC}) { nodes { name color } }
  }
}`;

export async function getPrOptions({ repo }: RpcInput<typeof prOptionsRpc>): Promise<RpcOutput<typeof prOptionsRpc>> {
  const { owner, name } = validRepo(repo);
  const data = await graphql<{ repository: { assignableUsers: { nodes: { login: string; name: string | null }[] }; labels: { nodes: { name: string; color: string }[] } } | null }>(OPTIONS_QUERY, { owner, name });
  if (!data.repository) throw new Error(`Can't see ${repo}`);
  return { users: data.repository.assignableUsers.nodes, labels: data.repository.labels.nodes };
}
