import { jobIdFromUrl } from "./job-logs.ts";

export interface PrRef {
  owner: string;
  name: string;
  number: number;
}


const PR_URL = /https:\/\/github\.com\/([\w.-]+)\/([\w.-]+)\/pull\/(\d+)/g;
// GitHub's Int is 32-bit: a bigger number would fail the whole batched query it is in.
const MAX_PR_NUMBER = 2 ** 31 - 1;

export function extractPrRefs(texts: (string | null | undefined)[]): PrRef[] {
  const seen = new Map<string, PrRef>();
  for (const text of texts) {
    for (const match of (text ?? "").matchAll(PR_URL)) {
      const ref = { owner: match[1], name: match[2], number: Number(match[3]) };
      if (!Number.isSafeInteger(ref.number) || ref.number < 1 || ref.number > MAX_PR_NUMBER) continue;
      if (!isRepoPart(ref.owner) || !isRepoPart(ref.name)) continue;
      const key = `${ref.owner}/${ref.name}#${ref.number}`.toLowerCase();
      if (!seen.has(key)) seen.set(key, ref);
    }
  }
  return [...seen.values()];
}

// One owner or repo name: letters, digits, ".", "-" and "_", but not "." or ".." (they would walk
// up a REST path such as repos/<owner>/<name>/...).
function isRepoPart(part: string): boolean {
  return /^[\w.-]+$/.test(part) && part !== "." && part !== "..";
}

// "owner/name", checked, for REST paths and GraphQL variables. The one check every gh call uses.
export function validRepo(repo: string): { owner: string; name: string } {
  const match = /^([\w.-]+)\/([\w.-]+)$/.exec(repo);
  if (!match || !isRepoPart(match[1]!) || !isRepoPart(match[2]!)) throw new Error(`Not a repo: ${repo}`);
  return { owner: match[1]!, name: match[2]! };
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
