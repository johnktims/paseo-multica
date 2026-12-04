import { jobIdFromUrl } from "./job-logs.ts";

export interface PrRef {
  owner: string;
  name: string;
  number: number;
}

export interface ActionablePr {
  repo: string;
  number: number;
  headSha: string;
  isDraft: boolean;
  canAdminMerge: boolean;
  canEnableAutoMerge: boolean;
  canDisableAutoMerge: boolean;
  mergeMethod: string;
}

export type PrAction = "approve" | "changes" | "admin_merge" | "auto_on" | "auto_off" | "ready" | "to_draft";
export type CommentTarget = { kind: "top" } | { kind: "inline"; path: string; line: number };

const PR_URL = /https:\/\/github\.com\/([\w.-]+)\/([\w.-]+)\/pull\/(\d+)/g;

export function extractPrRefs(texts: (string | null | undefined)[]): PrRef[] {
  const seen = new Map<string, PrRef>();
  for (const text of texts) {
    for (const match of (text ?? "").matchAll(PR_URL)) {
      const ref = { owner: match[1], name: match[2], number: Number(match[3]) };
      const key = `${ref.owner}/${ref.name}#${ref.number}`.toLowerCase();
      if (!seen.has(key)) seen.set(key, ref);
    }
  }
  return [...seen.values()];
}

export function prActionArgs(pr: ActionablePr, action: PrAction, body: string): string[] {
  const text = body.trim();
  const ref = [String(pr.number), "--repo", pr.repo];
  const method = `--${pr.mergeMethod.toLowerCase() || "squash"}`;
  switch (action) {
    case "approve":
      return ["pr", "review", ...ref, "--approve", ...(text ? ["--body", text] : [])];
    case "changes":
      if (!text) throw new Error("Requesting changes needs a comment");
      return ["pr", "review", ...ref, "--request-changes", "--body", text];
    case "admin_merge":
      if (!pr.canAdminMerge) throw new Error("You can't admin merge this PR");
      return ["pr", "merge", ...ref, "--admin", method];
    case "auto_on":
      if (!pr.canEnableAutoMerge) throw new Error("Auto-merge can't be enabled on this PR");
      return ["pr", "merge", ...ref, "--auto", method];
    case "auto_off":
      if (!pr.canDisableAutoMerge) throw new Error("Auto-merge can't be turned off on this PR");
      return ["pr", "merge", ...ref, "--disable-auto"];
    case "ready":
      if (!pr.isDraft) throw new Error("This PR is already ready for review");
      return ["pr", "ready", ...ref];
    case "to_draft":
      if (pr.isDraft) throw new Error("This PR is already a draft");
      return ["pr", "ready", ...ref, "--undo"];
  }
}

export function prCommentArgs(pr: ActionablePr, target: CommentTarget, body: string): string[] {
  const text = body.trim();
  if (!text) throw new Error("Write a comment first");
  if (target.kind === "top") return ["pr", "comment", String(pr.number), "--repo", pr.repo, "--body", text];
  return [
    "api", "-X", "POST", `repos/${pr.repo}/pulls/${pr.number}/comments`,
    "-f", `body=${text}`, "-f", `commit_id=${pr.headSha}`, "-f", `path=${target.path}`, "-F", `line=${target.line}`, "-f", "side=RIGHT",
  ];
}

export function displayCommand(args: string[]): string {
  return ["gh", ...args.map((arg) => (/^[\w@%+=:,./[\]-]+$/.test(arg) ? arg : `'${arg.replace(/'/g, `'\\''`)}'`))].join(" ");
}

export interface RawCheck {
  __typename: string;
  name?: string;
  status?: string;
  conclusion?: string | null;
  detailsUrl?: string | null;
  context?: string;
  state?: string;
  targetUrl?: string | null;
}

export type CheckResult = "passed" | "skipped" | "failed" | "pending";

const PASSING = new Set(["SUCCESS", "NEUTRAL"]);
const FAILING = new Set(["FAILURE", "TIMED_OUT", "CANCELLED", "ACTION_REQUIRED", "STARTUP_FAILURE", "ERROR"]);

function checkResult(check: RawCheck): CheckResult {
  const outcome = check.__typename === "CheckRun" ? (check.status === "COMPLETED" ? (check.conclusion ?? "") : "") : (check.state ?? "");
  if (outcome === "SKIPPED") return "skipped";
  if (PASSING.has(outcome)) return "passed";
  if (FAILING.has(outcome)) return "failed";
  return "pending";
}

export function summarizeChecks(raw: RawCheck[]): { passed: number; skipped: number; failed: number; pending: number; checks: { name: string; result: CheckResult; url: string | null; jobId: number | null }[] } {
  const checks = raw.map((check) => ({
    name: check.name ?? check.context ?? "check",
    result: checkResult(check),
    url: check.detailsUrl ?? check.targetUrl ?? null,
    jobId: check.__typename === "CheckRun" ? jobIdFromUrl(check.detailsUrl) : null,
  }));
  const count = (result: CheckResult) => checks.filter((check) => check.result === result).length;
  return { passed: count("passed"), skipped: count("skipped"), failed: count("failed"), pending: count("pending"), checks };
}
