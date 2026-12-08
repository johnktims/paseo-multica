// A stand-in for `gh` in the dev harness. It answers the commands and GraphQL operations the plugin
// uses from invented fixtures (fixtures.mjs), keeps writes in a state file (store.mjs), logs every
// call, and fails loudly on anything it doesn't know, so nothing ever reaches GitHub.
import { appendFileSync } from "node:fs";
import { jobFor } from "./fixtures.mjs";
import {
  baseSha, canWrite, diffOf, findPr, findPrById, headSha, latestOpinions, load, mergeStateStatus, mutate, nextId, reviewDecision, stats,
} from "./store.mjs";

const argv = process.argv.slice(2);
if (process.env.FAKE_GH_LOG) appendFileSync(process.env.FAKE_GH_LOG, `${new Date().toISOString()} ${JSON.stringify(argv)}\n`);

class Fail extends Error {}
const fail = (message) => {
  throw new Fail(message);
};

// Flags that never take a value, per command. Everything else starting with -- takes the next arg.
const BOOLEAN = {
  "pr review": ["approve", "request-changes", "comment"],
  "pr merge": ["admin", "auto", "delete-branch", "disable-auto", "merge", "rebase", "squash"],
  "pr update-branch": ["rebase"],
  "pr ready": ["undo"],
  "pr close": ["delete-branch"],
  "run rerun": ["failed", "debug"],
  api: ["allow-escape-sequences", "paginate", "silent", "include"],
};
const SHORT = { R: "repo", b: "body", t: "title", f: "raw-field", F: "field", H: "header", X: "method", c: "comment", d: "delete-branch", s: "squash", m: "merge", r: "rebase", a: "approve" };

function parse(command, args) {
  const booleans = new Set(BOOLEAN[command] ?? []);
  const positional = [];
  const flags = {};
  const add = (name, value) => (flags[name] = [...(flags[name] ?? []), value]);
  for (let i = 0; i < args.length; i++) {
    const arg = args[i];
    let name = null;
    if (arg.startsWith("--")) name = arg.slice(2);
    else if (/^-[A-Za-z]$/.test(arg)) name = SHORT[arg.slice(1)] ?? fail(`unknown shorthand flag: ${arg}`);
    if (name === null) {
      positional.push(arg);
      continue;
    }
    const eq = name.indexOf("=");
    if (eq >= 0) add(name.slice(0, eq), name.slice(eq + 1));
    else if (booleans.has(name)) add(name, true);
    else if (i + 1 < args.length) add(name, args[++i]);
    else fail(`flag needs an argument: --${name}`);
  }
  const one = (name) => flags[name]?.at(-1);
  const all = (name) => flags[name] ?? [];
  return { positional, flags, one, all };
}

const out = (value) => process.stdout.write(typeof value === "string" ? value : `${JSON.stringify(value)}\n`);

// ---- GraphQL ----

function variables(parsed) {
  const vars = {};
  for (const raw of parsed.all("raw-field")) {
    const eq = raw.indexOf("=");
    vars[raw.slice(0, eq)] = raw.slice(eq + 1);
  }
  for (const raw of parsed.all("field")) {
    const eq = raw.indexOf("=");
    const value = raw.slice(eq + 1);
    vars[raw.slice(0, eq)] = value === "null" ? null : value === "true" ? true : value === "false" ? false : /^-?\d+$/.test(value) ? Number(value) : value;
  }
  return vars;
}

const login = (name) => (name ? { login: name } : null);

function checkNodes(pr) {
  return pr.checks.map((c) => ({
    __typename: "CheckRun",
    name: c.name,
    status: c.status,
    conclusion: c.conclusion,
    detailsUrl: c.runId ? `https://github.com/${pr.repo}/actions/runs/${c.runId}/job/${c.jobId}` : null,
    checkSuite: { workflowRun: c.runId ? { databaseId: c.runId } : null },
  }));
}

function viewerFacts(state, pr) {
  const write = canWrite(state, pr);
  const repo = state.repos[pr.repo];
  const open = pr.state === "OPEN";
  const author = pr.author === state.viewer;
  const mergeState = mergeStateStatus(state, pr);
  return {
    viewerDidAuthor: author,
    viewerCanUpdate: write || author,
    viewerCanUpdateBranch: open && (write || author) && pr.behind && !pr.conflict,
    viewerCanClose: open && (write || author),
    viewerCanReopen: pr.state === "CLOSED" && (write || author),
    viewerCanAssign: write,
    viewerCanLabel: write,
    viewerCanMergeAsAdmin: open && repo.permission === "ADMIN" && repo.protected && !pr.isDraft,
    viewerCanEnableAutoMerge: open && write && repo.autoMergeAllowed && !pr.autoMerge && !pr.isDraft && mergeState !== "CLEAN",
    viewerCanDisableAutoMerge: open && write && Boolean(pr.autoMerge),
  };
}

function summary(state, pr) {
  const { additions, deletions, changedFiles } = stats(pr);
  const mine = pr.reviews.filter((r) => r.author === state.viewer && r.state !== "PENDING");
  return {
    number: pr.number,
    title: pr.title,
    url: `https://github.com/${pr.repo}/pull/${pr.number}`,
    isDraft: pr.isDraft,
    state: pr.state,
    additions,
    deletions,
    changedFiles,
    headRefOid: headSha(pr),
    headRefName: pr.headRef,
    reviewDecision: reviewDecision(state, pr),
    mergeStateStatus: mergeStateStatus(state, pr),
    autoMergeRequest: pr.autoMerge ? { mergeMethod: pr.autoMerge.toUpperCase() } : null,
    repository: { nameWithOwner: pr.repo, viewerDefaultMergeMethod: state.repos[pr.repo].defaultMethod },
    commits: { nodes: [{ commit: { statusCheckRollup: { contexts: { nodes: checkNodes(pr) } } } }] },
    updatedAt: pr.updatedAt,
    headRefName: pr.headRef,
    author: login(pr.author),
    viewerLatestReview: mine.length ? { state: mine.at(-1).state } : null,
    viewerLatestReviewRequest: pr.reviewRequests.includes(state.viewer) ? { id: `RR_${pr.id}` } : null,
    ...viewerFacts(state, pr),
  };
}

function page(state, vars) {
  const repoName = `${vars.owner}/${vars.name}`;
  const repo = state.repos[repoName];
  if (!repo) fail(`GraphQL: Could not resolve to a Repository with the name '${repoName}'. (repository)`);
  const pr = findPr(state, repoName, vars.number);
  const base = summary(state, pr);
  const pending = pr.pendingReview ? pr.reviews.find((r) => r.id === pr.pendingReview) : null;
  return {
    viewer: { login: state.viewer },
    repository: {
      nameWithOwner: repoName,
      viewerPermission: repo.permission,
      viewerDefaultMergeMethod: repo.defaultMethod,
      mergeCommitAllowed: repo.methods.merge,
      squashMergeAllowed: repo.methods.squash,
      rebaseMergeAllowed: repo.methods.rebase,
      deleteBranchOnMerge: repo.deleteBranchOnMerge,
      autoMergeAllowed: repo.autoMergeAllowed,
      pullRequest: {
        ...base,
        id: pr.id,
        body: pr.body,
        locked: false,
        createdAt: pr.createdAt,
        headRefName: pr.headRef,
        baseRefName: pr.baseRef,
        mergeable: pr.conflict ? "CONFLICTING" : "MERGEABLE",
        assignees: { nodes: pr.assignees.map((name) => ({ login: name })) },
        labels: { nodes: pr.labels.map((name) => state.labels.find((l) => l.name === name) ?? { name, color: "cccccc" }) },
        reviewRequests: { nodes: pr.reviewRequests.map((name) => ({ requestedReviewer: { __typename: "User", login: name } })) },
        latestOpinionatedReviews: { nodes: latestOpinions(pr).map((r) => ({ id: r.id, state: r.state, author: login(r.author) })) },
        reviews: { nodes: pr.reviews.slice(-50).map((r) => ({ id: r.id, state: r.state, body: r.body, submittedAt: r.submittedAt, createdAt: r.submittedAt ?? pr.createdAt, viewerDidAuthor: r.author === state.viewer, author: login(r.author) })) },
        pending: { nodes: pending ? [{ id: pending.id, viewerDidAuthor: true, comments: { totalCount: pr.threads.flatMap((t) => t.comments).filter((c) => c.reviewId === pending.id).length } }] : [] },
        comments: { nodes: pr.comments.slice(-50).map((c) => ({ id: c.id, body: c.body, createdAt: c.createdAt, author: login(c.author) })) },
        reviewThreads: {
          nodes: pr.threads.map((t) => ({
            id: t.id,
            path: t.path,
            line: t.line,
            // Like GitHub: a single-line thread reports its own line as the start.
            startLine: t.startLine ?? t.line,
            originalLine: t.originalLine,
            originalStartLine: t.originalStartLine,
            diffSide: t.side,
            isResolved: t.isResolved,
            isOutdated: t.isOutdated,
            viewerCanReply: !t.comments.every((c) => c.state === "PENDING"),
            viewerCanResolve: !t.isResolved && canWrite(state, pr),
            viewerCanUnresolve: t.isResolved && canWrite(state, pr),
            comments: { nodes: t.comments.map((c) => ({ id: c.id, body: c.body, createdAt: c.createdAt, diffHunk: c.diffHunk, state: c.state, author: login(c.author) })) },
          })),
        },
      },
    },
  };
}

// Line numbers each side of a file shows in the diff, for validating comment positions like GitHub does.
function diffLines(pr, path) {
  const diff = diffOf({ ...pr, files: pr.files.filter((f) => f.path === path) });
  const left = new Map();
  const right = new Map();
  let oldNo = 0;
  let newNo = 0;
  let hunk = -1;
  for (const line of diff.split("\n")) {
    const header = /^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@/.exec(line);
    if (header) {
      oldNo = Number(header[1]);
      newNo = Number(header[2]);
      hunk++;
    } else if (hunk < 0 || line.startsWith("+++") || line.startsWith("---")) continue;
    else if (line.startsWith("+")) right.set(newNo++, hunk);
    else if (line.startsWith("-")) left.set(oldNo++, hunk);
    else if (line.startsWith(" ")) {
      left.set(oldNo++, hunk);
      right.set(newNo++, hunk);
    }
  }
  return { LEFT: left, RIGHT: right };
}

function newThread(state, pr, vars, reviewId, commentState) {
  if (!pr.files.some((f) => f.path === vars.path)) fail(`GraphQL: Path could not be resolved (${vars.path})`);
  const lines = diffLines(pr, vars.path)[vars.side] ?? fail(`GraphQL: invalid side ${vars.side}`);
  if (!lines.has(vars.line)) fail("GraphQL: Pull request review thread line must be part of the diff");
  if (vars.startLine !== null && vars.startLine !== undefined) {
    if (!lines.has(vars.startLine) || lines.get(vars.startLine) !== lines.get(vars.line)) fail("GraphQL: Pull request review thread start line must be part of the same hunk as the line.");
    if (vars.startLine >= vars.line) fail("GraphQL: start_line must precede the end line");
  }
  if (!String(vars.body ?? "").trim()) fail("GraphQL: Body can't be blank");
  const thread = {
    id: nextId(state, "PRRT"),
    path: vars.path,
    side: vars.side,
    line: vars.line,
    startLine: vars.startLine ?? null,
    originalLine: vars.line,
    originalStartLine: vars.startLine ?? null,
    isOutdated: false,
    isResolved: false,
    comments: [{ id: nextId(state, "PRRC"), author: state.viewer, body: vars.body, createdAt: new Date().toISOString(), state: commentState, diffHunk: "", reviewId }],
  };
  pr.threads.push(thread);
  return thread;
}

function touch(pr) {
  pr.updatedAt = new Date().toISOString();
}

function needVars(vars, names) {
  for (const name of names) if (!(name in vars)) fail(`GraphQL: Variable $${name} of required type was not provided.`);
}

const MUTATIONS = {
  CommentNow(state, vars) {
    needVars(vars, ["pr", "sha", "path", "line", "side", "body"]);
    const pr = findPrById(state, vars.pr);
    if (vars.sha !== headSha(pr)) fail("GraphQL: commitOID is not the head of the pull request");
    if (pr.pendingReview) fail("GraphQL: You can only have one pending review per pull request");
    const review = { id: nextId(state, "PRR"), author: state.viewer, state: "COMMENTED", body: "", submittedAt: new Date().toISOString() };
    pr.reviews.push(review);
    newThread(state, pr, vars, review.id, "SUBMITTED");
    touch(pr);
    return { addPullRequestReview: { pullRequestReview: { id: review.id, state: review.state } } };
  },
  StartReview(state, vars) {
    needVars(vars, ["pr", "sha", "path", "line", "side", "body"]);
    const pr = findPrById(state, vars.pr);
    if (vars.sha !== headSha(pr)) fail("GraphQL: commitOID is not the head of the pull request");
    if (pr.pendingReview) fail("GraphQL: You can only have one pending review per pull request");
    const review = { id: nextId(state, "PRR"), author: state.viewer, state: "PENDING", body: "", submittedAt: null };
    pr.reviews.push(review);
    pr.pendingReview = review.id;
    newThread(state, pr, vars, review.id, "PENDING");
    return { addPullRequestReview: { pullRequestReview: { id: review.id, state: "PENDING" } } };
  },
  QueueComment(state, vars) {
    needVars(vars, ["review", "path", "line", "side", "body"]);
    const pr = state.prs.find((p) => p.pendingReview === vars.review) ?? fail(`GraphQL: Could not resolve to a node with the global id of '${vars.review}'`);
    const thread = newThread(state, pr, vars, vars.review, "PENDING");
    return { addPullRequestReviewThread: { thread: { id: thread.id } } };
  },
  Reply(state, vars) {
    needVars(vars, ["thread", "body"]);
    const pr = state.prs.find((p) => p.threads.some((t) => t.id === vars.thread)) ?? fail(`GraphQL: Could not resolve to a node with the global id of '${vars.thread}'`);
    if (!String(vars.body).trim()) fail("GraphQL: Body can't be blank");
    const thread = pr.threads.find((t) => t.id === vars.thread);
    const comment = { id: nextId(state, "PRRC"), author: state.viewer, body: vars.body, createdAt: new Date().toISOString(), state: "SUBMITTED", diffHunk: thread.comments[0]?.diffHunk ?? "", reviewId: null };
    thread.comments.push(comment);
    touch(pr);
    return { addPullRequestReviewThreadReply: { comment: { id: comment.id } } };
  },
  Resolve: (state, vars) => setResolved(state, vars, true),
  Unresolve: (state, vars) => setResolved(state, vars, false),
  SubmitReview(state, vars) {
    needVars(vars, ["review", "event"]);
    const pr = state.prs.find((p) => p.pendingReview === vars.review) ?? fail(`GraphQL: Could not resolve to a node with the global id of '${vars.review}'`);
    if (pr.author === state.viewer && vars.event !== "COMMENT") fail(`GraphQL: Can not ${vars.event === "APPROVE" ? "approve" : "request changes on"} your own pull request`);
    const review = pr.reviews.find((r) => r.id === vars.review);
    review.state = { APPROVE: "APPROVED", REQUEST_CHANGES: "CHANGES_REQUESTED", COMMENT: "COMMENTED" }[vars.event] ?? fail(`GraphQL: invalid event ${vars.event}`);
    review.body = vars.body ?? "";
    review.submittedAt = new Date().toISOString();
    for (const comment of pr.threads.flatMap((t) => t.comments)) if (comment.reviewId === review.id) comment.state = "SUBMITTED";
    pr.pendingReview = null;
    pr.reviewRequests = pr.reviewRequests.filter((name) => name !== state.viewer);
    touch(pr);
    return { submitPullRequestReview: { pullRequestReview: { id: review.id, state: review.state } } };
  },
  DiscardReview(state, vars) {
    needVars(vars, ["review"]);
    const pr = state.prs.find((p) => p.pendingReview === vars.review) ?? fail(`GraphQL: Could not resolve to a node with the global id of '${vars.review}'`);
    pr.reviews = pr.reviews.filter((r) => r.id !== vars.review);
    for (const thread of pr.threads) thread.comments = thread.comments.filter((c) => c.reviewId !== vars.review);
    pr.threads = pr.threads.filter((t) => t.comments.length > 0);
    pr.pendingReview = null;
    return { deletePullRequestReview: { pullRequestReview: { id: vars.review } } };
  },
  DeleteComment(state, vars) {
    needVars(vars, ["id"]);
    const pr = state.prs.find((p) => p.threads.some((t) => t.comments.some((c) => c.id === vars.id))) ?? fail(`GraphQL: Could not resolve to a node with the global id of '${vars.id}'`);
    for (const thread of pr.threads) thread.comments = thread.comments.filter((c) => c.id !== vars.id);
    pr.threads = pr.threads.filter((t) => t.comments.length > 0);
    return { deletePullRequestReviewComment: { pullRequestReview: { id: pr.pendingReview } } };
  },
  DismissReview(state, vars) {
    needVars(vars, ["review", "message"]);
    const pr = state.prs.find((p) => p.reviews.some((r) => r.id === vars.review)) ?? fail(`GraphQL: Could not resolve to a node with the global id of '${vars.review}'`);
    if (!canWrite(state, pr)) fail("GraphQL: Viewer does not have permission to dismiss this review");
    const review = pr.reviews.find((r) => r.id === vars.review);
    if (!["APPROVED", "CHANGES_REQUESTED"].includes(review.state)) fail("GraphQL: Can not dismiss a commented pull request review");
    review.state = "DISMISSED";
    touch(pr);
    return { dismissPullRequestReview: { pullRequestReview: { id: review.id, state: "DISMISSED" } } };
  },
};

function setResolved(state, vars, resolved) {
  needVars(vars, ["thread"]);
  const pr = state.prs.find((p) => p.threads.some((t) => t.id === vars.thread)) ?? fail(`GraphQL: Could not resolve to a node with the global id of '${vars.thread}'`);
  const thread = pr.threads.find((t) => t.id === vars.thread);
  thread.isResolved = resolved;
  return { [resolved ? "resolveReviewThread" : "unresolveReviewThread"]: { thread: { id: thread.id, isResolved: resolved } } };
}

function graphql(parsed) {
  const vars = variables(parsed);
  const query = vars.query ?? fail("gh api graphql: a query is required");
  const operation = /^\s*(query|mutation)\s+(\w+)/.exec(query) ?? fail(`fake gh: unnamed GraphQL operation is not supported: ${query.slice(0, 80)}`);
  const [, kind, name] = operation;
  if (kind === "query") {
    const state = load();
    if (name === "PrPage") return { data: page(state, vars) };
    if (name === "PrOptions") {
      if (!state.repos[`${vars.owner}/${vars.name}`]) fail(`GraphQL: Could not resolve to a Repository with the name '${vars.owner}/${vars.name}'.`);
      return { data: { repository: { assignableUsers: { nodes: state.users }, labels: { nodes: [...state.labels].sort((a, b) => a.name.localeCompare(b.name)) } } } };
    }
    if (name === "PrSummaries") {
      const data = {};
      const errors = [];
      // Owner, name and number come as variables ($o0, $r0, $n0 for alias p0), never inlined.
      for (const match of query.matchAll(/(p\d+): repository\(owner: \$(\w+), name: \$(\w+)\) \{ pullRequest\(number: \$(\w+)\)/g)) {
        const [, alias, ownerVar, nameVar, numberVar] = match;
        const [owner, repoName, number] = [vars[ownerVar], vars[nameVar], vars[numberVar]];
        if (typeof owner !== "string" || typeof repoName !== "string" || typeof number !== "number") fail(`fake gh: PrSummaries is missing variables for ${alias}`);
        const pr = state.prs.find((p) => p.repo === `${owner}/${repoName}` && p.number === Number(number));
        if (!pr) {
          data[alias] = null;
          errors.push({ message: `Could not resolve to a Repository with the name '${owner}/${repoName}'.`, path: [alias] });
        } else data[alias] = { pullRequest: { ...summary(state, pr), body: pr.body } };
      }
      return errors.length ? { data, errors } : { data };
    }
    fail(`fake gh: unsupported GraphQL query ${name}`);
  }
  const mutation = MUTATIONS[name] ?? fail(`fake gh: unsupported GraphQL mutation ${name}`);
  return { data: mutate((state) => mutation(state, vars)) };
}

// ---- REST ----

function api(parsed) {
  const path = parsed.positional[0] ?? fail("gh api: a path is required");
  if (path === "graphql") return out(graphql(parsed));
  const state = load();
  const contents = /^repos\/([\w.-]+\/[\w.-]+)\/contents\/(.+)\?ref=([0-9a-f]+)$/.exec(path);
  if (contents) {
    const [, repo, encoded, ref] = contents;
    const filePath = encoded.split("/").map(decodeURIComponent).join("/");
    const pr = state.prs.find((p) => p.repo === repo && (headSha(p) === ref || baseSha(p) === ref)) ?? fail(`HTTP 404: No commit found for the ref ${ref}`);
    const file = pr.files.find((f) => f.path === filePath) ?? fail("HTTP 404: Not Found");
    const text = headSha(pr) === ref ? file.head : file.base;
    if (text === null) fail("HTTP 404: Not Found");
    return out(text);
  }
  const job = /^repos\/([\w.-]+\/[\w.-]+)\/actions\/jobs\/(\d+)(\/logs)?$/.exec(path);
  if (job) {
    const pr = state.prs.find((p) => p.repo === job[1] && p.checks.some((c) => c.jobId === Number(job[2]))) ?? fail("HTTP 404: Not Found");
    const { job: data, log } = jobFor(pr.checks.find((c) => c.jobId === Number(job[2])));
    return out(job[3] ? `${log}\n` : data);
  }
  fail(`fake gh: unsupported api path ${path}`);
}

// ---- gh pr / gh run ----

function prTarget(parsed) {
  const repo = parsed.one("repo") ?? fail("fake gh: --repo is required (the plugin always passes it)");
  const number = parsed.positional[0] ?? fail("fake gh: a PR number is required");
  return { repo, number: Number(number) };
}

function prCommand(sub, args) {
  const parsed = parse(`pr ${sub}`, args);
  const { repo, number } = prTarget(parsed);
  if (sub === "diff") return out(diffOf(findPr(load(), repo, number)));
  const message = mutate((state) => {
    const pr = findPr(state, repo, number);
    const write = canWrite(state, pr);
    const now = new Date().toISOString();
    const open = () => pr.state === "OPEN" || fail(`Pull request ${repo}#${number} is ${pr.state.toLowerCase()}`);
    switch (sub) {
      case "comment": {
        const body = parsed.one("body") ?? fail("fake gh: --body is required");
        pr.comments.push({ id: nextId(state, "IC"), author: state.viewer, body, createdAt: now });
        touch(pr);
        return `https://github.com/${repo}/pull/${number}#issuecomment-1\n`;
      }
      case "review": {
        open();
        const event = parsed.one("approve") ? "APPROVED" : parsed.one("request-changes") ? "CHANGES_REQUESTED" : parsed.one("comment") ? "COMMENTED" : fail("--approve, --request-changes, or --comment required when not running interactively");
        const body = parsed.one("body") ?? "";
        if (event !== "APPROVED" && !body) fail("body cannot be blank for request-changes or comment review");
        if (pr.author === state.viewer && event !== "COMMENTED") fail(`GraphQL: Can not ${event === "APPROVED" ? "approve" : "request changes on"} your own pull request (addPullRequestReview)`);
        if (pr.pendingReview) fail("GraphQL: You can only have one pending review per pull request (addPullRequestReview)");
        pr.reviews.push({ id: nextId(state, "PRR"), author: state.viewer, state: event, body, submittedAt: now });
        pr.reviewRequests = pr.reviewRequests.filter((name) => name !== state.viewer);
        touch(pr);
        return `- ${event === "APPROVED" ? "Approved" : event === "CHANGES_REQUESTED" ? "Requested changes to" : "Reviewed"} pull request ${repo}#${number}\n`;
      }
      case "merge": {
        if (parsed.one("disable-auto")) {
          if (!pr.autoMerge) fail("auto-merge is not enabled");
          pr.autoMerge = null;
          return `✓ Auto-merge disabled for pull request ${repo}#${number}\n`;
        }
        open();
        const methods = ["merge", "squash", "rebase"].filter((m) => parsed.one(m));
        if (methods.length !== 1) fail("specify exactly one of --merge, --squash or --rebase");
        const method = methods[0];
        if (!state.repos[repo].methods[method]) fail(`GraphQL: ${method} merges are not allowed on this repository (mergePullRequest)`);
        const match = parsed.one("match-head-commit");
        if (match && match !== headSha(pr)) fail("GraphQL: Head branch was modified. Review and try the merge again. (mergePullRequest)");
        if (pr.isDraft) fail(`Pull request ${repo}#${number} is still a draft`);
        if (parsed.one("auto")) {
          if (!state.repos[repo].autoMergeAllowed) fail("GraphQL: Auto merge is not allowed for this repository (enablePullRequestAutoMerge)");
          pr.autoMerge = method;
          return `✓ Pull request ${repo}#${number} will be automatically merged via ${method} when all requirements are met\n`;
        }
        if (pr.conflict) fail(`Pull request ${repo}#${number} is not mergeable: the merge commit cannot be cleanly created.`);
        if (parsed.one("admin")) {
          if (state.repos[repo].permission !== "ADMIN") fail("GraphQL: Viewer is not an admin of this repository (mergePullRequest)");
        } else if (!write) fail("GraphQL: Viewer does not have permission to merge (mergePullRequest)");
        else if (mergeStateStatus(state, pr) !== "CLEAN") fail(`Pull request ${repo}#${number} is not mergeable: the base branch policy prohibits the merge.`);
        pr.state = "MERGED";
        pr.mergedAt = now;
        pr.autoMerge = null;
        if (parsed.one("delete-branch")) pr.headDeleted = true;
        touch(pr);
        return `✓ ${method === "squash" ? "Squashed and merged" : method === "rebase" ? "Rebased and merged" : "Merged"} pull request ${repo}#${number}\n${parsed.one("delete-branch") ? `✓ Deleted remote branch ${pr.headRef}\n` : ""}`;
      }
      case "update-branch": {
        open();
        if (!write && pr.author !== state.viewer) fail("GraphQL: Viewer does not have permission to update this branch");
        if (pr.conflict) fail("GraphQL: merge conflict between base and head (updatePullRequestBranch)");
        if (!pr.behind) return `✓ PR branch already up-to-date\n`;
        pr.behind = false;
        pr.revision += 1;
        touch(pr);
        return `✓ PR branch updated\n`;
      }
      case "ready":
        open();
        if (parsed.one("undo")) {
          if (pr.isDraft) return `! Pull request ${repo}#${number} is already a draft\n`;
          pr.isDraft = true;
          pr.autoMerge = null;
          return `✓ Pull request ${repo}#${number} is converted to "draft"\n`;
        }
        if (!pr.isDraft) return `! Pull request ${repo}#${number} is already "ready for review"\n`;
        pr.isDraft = false;
        touch(pr);
        return `✓ Pull request ${repo}#${number} is marked as "ready for review"\n`;
      case "close": {
        open();
        const comment = parsed.one("comment");
        if (comment) pr.comments.push({ id: nextId(state, "IC"), author: state.viewer, body: comment, createdAt: now });
        pr.state = "CLOSED";
        if (parsed.one("delete-branch")) pr.headDeleted = true;
        touch(pr);
        return `✓ Closed pull request ${repo}#${number}\n`;
      }
      case "reopen":
        if (pr.state === "MERGED") fail(`Pull request ${repo}#${number} can't be reopened because it was already merged`);
        if (pr.state === "OPEN") return `! Pull request ${repo}#${number} is already open\n`;
        pr.state = "OPEN";
        touch(pr);
        return `✓ Reopened pull request ${repo}#${number}\n`;
      case "edit": {
        const known = new Set(state.users.map((u) => u.login));
        const user = (name) => (known.has(name) ? name : fail(`'${name}' not found`));
        const label = (name) => (state.labels.some((l) => l.name === name) ? name : fail(`'${name}' not found`));
        const title = parsed.one("title");
        const body = parsed.one("body");
        if (title !== undefined) pr.title = title;
        if (body !== undefined) pr.body = body;
        for (const name of parsed.all("add-assignee")) if (!pr.assignees.includes(user(name))) pr.assignees.push(name);
        pr.assignees = pr.assignees.filter((name) => !parsed.all("remove-assignee").includes(name));
        for (const name of parsed.all("add-reviewer")) {
          if (user(name) === pr.author) fail("GraphQL: Review cannot be requested from pull request author.");
          if (!pr.reviewRequests.includes(name)) pr.reviewRequests.push(name);
        }
        pr.reviewRequests = pr.reviewRequests.filter((name) => !parsed.all("remove-reviewer").includes(name));
        for (const name of parsed.all("add-label")) if (!pr.labels.includes(label(name))) pr.labels.push(name);
        pr.labels = pr.labels.filter((name) => !parsed.all("remove-label").includes(name));
        touch(pr);
        return `https://github.com/${repo}/pull/${number}\n`;
      }
      default:
        fail(`fake gh: unsupported command pr ${sub}`);
    }
  });
  out(message);
}

function runCommand(sub, args) {
  if (sub !== "rerun") fail(`fake gh: unsupported command run ${sub}`);
  const parsed = parse("run rerun", args);
  const repo = parsed.one("repo") ?? fail("fake gh: --repo is required");
  const runId = Number(parsed.positional[0] ?? fail("fake gh: a run ID is required"));
  if (!parsed.one("failed")) fail("fake gh: only `run rerun --failed` is supported");
  const message = mutate((state) => {
    const pr = state.prs.find((p) => p.repo === repo && p.checks.some((c) => c.runId === runId)) ?? fail(`HTTP 404: Not Found (https://api.github.com/repos/${repo}/actions/runs/${runId})`);
    const failed = pr.checks.filter((c) => c.runId === runId && c.conclusion === "FAILURE");
    if (!failed.length) fail(`run ${runId} cannot be rerun; there are no failed jobs`);
    for (const c of failed) Object.assign(c, { status: "IN_PROGRESS", conclusion: null });
    return `✓ Requested rerun (failed jobs) of run ${runId}\n`;
  });
  out(message);
}

try {
  const [group, sub, ...rest] = argv;
  if (group === "api") api(parse("api", argv.slice(1)));
  else if (group === "pr" && sub) prCommand(sub, rest);
  else if (group === "run" && sub) runCommand(sub, rest);
  else fail(`fake gh: unsupported command ${argv.slice(0, 2).join(" ")}`);
} catch (error) {
  process.stderr.write(`${error instanceof Fail ? error.message : `fake gh crashed: ${error.stack ?? error}`}\n`);
  process.exit(1);
}
