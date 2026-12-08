// State for the fake gh: one JSON file seeded from fixtures.mjs, plus the derived facts GitHub
// would compute (diffs, head SHAs, review decision, merge state).
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { seedGh } from "./fixtures.mjs";

export function statePath() {
  return process.env.FAKE_GH_STATE || join(tmpdir(), "fake-gh-state.json");
}

function lineOf(text, snippet) {
  const index = (text ?? "").split("\n").findIndex((line) => line.includes(snippet));
  if (index < 0) throw new Error(`fixture snippet not found: ${snippet}`);
  return index + 1;
}

export function nextId(state, prefix) {
  state.counter += 1;
  return `${prefix}_kw${String(state.counter).padStart(6, "0")}`;
}

function seedState() {
  const raw = seedGh();
  const state = { ...raw, prs: [] };
  for (const pr of raw.prs) {
    const out = {
      ...pr,
      id: nextId(state, "PR"),
      revision: 1,
      autoMerge: null,
      reviews: [],
      comments: [],
      threads: [],
      pendingReview: null,
    };
    for (const review of pr.reviews) out.reviews.push({ id: nextId(state, "PRR"), author: review.author, state: review.state, body: review.body, submittedAt: new Date(Date.now() - review.minutesAgo * 60_000).toISOString() });
    for (const comment of pr.comments) out.comments.push({ id: nextId(state, "IC"), author: comment.author, body: comment.body, createdAt: new Date(Date.now() - comment.minutesAgo * 60_000).toISOString() });
    for (const thread of pr.threads) {
      const file = pr.files.find((f) => f.path === thread.path);
      const line = thread.outdated ? null : lineOf(thread.side === "LEFT" ? file.base : file.head, thread.match);
      out.threads.push({
        id: nextId(state, "PRRT"),
        path: thread.path,
        side: thread.side,
        line,
        startLine: null,
        originalLine: thread.outdated?.originalLine ?? line,
        originalStartLine: null,
        isOutdated: Boolean(thread.outdated),
        isResolved: thread.resolved,
        comments: thread.comments.map((c) => ({
          id: nextId(state, "PRRC"),
          author: c.author,
          body: c.body,
          createdAt: new Date(Date.now() - c.minutesAgo * 60_000).toISOString(),
          state: "SUBMITTED",
          diffHunk: thread.outdated?.diffHunk ?? "",
          reviewId: null,
        })),
      });
    }
    state.prs.push(out);
  }
  return state;
}

export function load() {
  const path = statePath();
  if (!existsSync(path)) {
    const fresh = seedState();
    save(fresh);
    return fresh;
  }
  return JSON.parse(readFileSync(path, "utf8"));
}

export function save(state) {
  const path = statePath();
  mkdirSync(dirname(path), { recursive: true });
  const temp = `${path}.${process.pid}.tmp`;
  writeFileSync(temp, JSON.stringify(state));
  renameSync(temp, path);
}

export function mutate(change) {
  const lock = `${statePath()}.lock`;
  const started = Date.now();
  for (;;) {
    try {
      mkdirSync(lock, { recursive: false });
      break;
    } catch {
      if (Date.now() - started > 5000) rmSync(lock, { recursive: true, force: true });
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 20);
    }
  }
  try {
    const state = load();
    const result = change(state);
    save(state);
    return result;
  } finally {
    rmSync(lock, { recursive: true, force: true });
  }
}

export function findPr(state, repo, number) {
  const pr = state.prs.find((p) => p.repo.toLowerCase() === String(repo).toLowerCase() && p.number === Number(number));
  if (!pr) throw new Error(`GraphQL: Could not resolve to a PullRequest with the number of ${number}. (repository.pullRequest)`);
  return pr;
}

export function findPrById(state, id) {
  const pr = state.prs.find((p) => p.id === id);
  if (!pr) throw new Error(`GraphQL: Could not resolve to a node with the global id of '${id}'`);
  return pr;
}

const sha = (...parts) => createHash("sha1").update(parts.join("\0")).digest("hex");

export function headSha(pr) {
  return sha(pr.repo, pr.number, pr.revision, ...pr.files.map((f) => f.head ?? ""));
}

export function baseSha(pr) {
  return sha(pr.repo, "base", pr.behind ? "old" : "new", ...pr.files.map((f) => f.base ?? ""));
}

// `gh pr diff`: a real unified diff of each fixture file, made with `git diff --no-index`.
export function diffOf(pr) {
  const dir = mkdtempSync(join(tmpdir(), "fake-gh-diff-"));
  try {
    const chunks = [];
    for (const file of pr.files) {
      const a = join(dir, "a");
      const b = join(dir, "b");
      if (file.base !== null) writeFileSync(a, file.base);
      if (file.head !== null) writeFileSync(b, file.head);
      const result = spawnSync("git", ["diff", "--no-index", "--no-color", "-U3", file.base === null ? "/dev/null" : a, file.head === null ? "/dev/null" : b], { encoding: "utf8", maxBuffer: 64 * 1024 * 1024 });
      const body = result.stdout.slice(result.stdout.indexOf("@@"));
      const header = [`diff --git a/${file.path} b/${file.path}`];
      if (file.base === null) header.push("new file mode 100644");
      if (file.head === null) header.push("deleted file mode 100644");
      header.push(`--- ${file.base === null ? "/dev/null" : `a/${file.path}`}`, `+++ ${file.head === null ? "/dev/null" : `b/${file.path}`}`);
      chunks.push(`${header.join("\n")}\n${body}`);
      rmSync(a, { force: true });
      rmSync(b, { force: true });
    }
    return chunks.join("");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

export function stats(pr) {
  let additions = 0;
  let deletions = 0;
  for (const line of diffOf(pr).split("\n")) {
    if (line.startsWith("+") && !line.startsWith("+++")) additions++;
    else if (line.startsWith("-") && !line.startsWith("---")) deletions++;
  }
  return { additions, deletions, changedFiles: pr.files.length };
}

const WRITE = new Set(["WRITE", "MAINTAIN", "ADMIN"]);

export function canWrite(state, pr) {
  return WRITE.has(state.repos[pr.repo].permission);
}

// The latest approval or change request per reviewer, like latestOpinionatedReviews.
export function latestOpinions(pr) {
  const latest = new Map();
  for (const review of pr.reviews) if (["APPROVED", "CHANGES_REQUESTED", "DISMISSED"].includes(review.state)) latest.set(review.author, review);
  return [...latest.values()].filter((review) => review.state !== "DISMISSED");
}

export function reviewDecision(state, pr) {
  const opinions = latestOpinions(pr);
  if (opinions.some((r) => r.state === "CHANGES_REQUESTED")) return "CHANGES_REQUESTED";
  return opinions.filter((r) => r.state === "APPROVED").length >= state.repos[pr.repo].requiredApprovals ? "APPROVED" : "REVIEW_REQUIRED";
}

export function checkState(pr) {
  if (pr.checks.some((c) => c.status !== "COMPLETED")) return "pending";
  return pr.checks.some((c) => c.conclusion === "FAILURE") ? "failing" : "passing";
}

export function mergeStateStatus(state, pr) {
  if (pr.state !== "OPEN") return "UNKNOWN";
  if (pr.conflict) return "DIRTY";
  if (pr.isDraft) return "DRAFT";
  if (pr.behind) return "BEHIND";
  // Every check is required in the fixtures, so pending checks block too.
  return reviewDecision(state, pr) === "APPROVED" && checkState(pr) === "passing" ? "CLEAN" : "BLOCKED";
}
