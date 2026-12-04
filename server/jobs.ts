import type { RpcInput, RpcOutput } from "@getpaseo/plugin";
import type { jobStepsRpc, stepLogRpc } from "../shared/contracts.ts";
import { gh } from "./gh.ts";
import { pageTail, stepLines, type StepWindow } from "./job-logs.ts";

const LOG_PAGE_LINES = 150;
const CACHED_JOBS = 3;
const CACHE_MS = 10 * 60_000;

interface RawJob {
  status: string;
  conclusion: string | null;
  steps: (StepWindow & { name: string; status: string; conclusion: string | null })[];
}

const logCache = new Map<string, { log: string; at: number }>();

function validRepo(repo: string): string {
  if (!/^[\w.-]+\/[\w.-]+$/.test(repo)) throw new Error(`Not a repo: ${repo}`);
  return repo;
}

async function loadJob(repo: string, jobId: number): Promise<RawJob> {
  return JSON.parse(await gh(["api", `repos/${validRepo(repo)}/actions/jobs/${jobId}`])) as RawJob;
}

async function loadLog(repo: string, jobId: number, finished: boolean): Promise<string> {
  const key = `${repo}#${jobId}`;
  const cached = logCache.get(key);
  if (cached && Date.now() - cached.at < CACHE_MS) return cached.log;
  const log = await gh(["api", `repos/${validRepo(repo)}/actions/jobs/${jobId}/logs`, "--allow-escape-sequences"], 120_000);
  if (finished) {
    logCache.delete(key);
    logCache.set(key, { log, at: Date.now() });
    while (logCache.size > CACHED_JOBS) logCache.delete(logCache.keys().next().value!);
  }
  return log;
}

function seconds(start: string | null, end: string | null): number | null {
  if (!start || !end) return null;
  return Math.max(0, Math.round((Date.parse(end) - Date.parse(start)) / 1000));
}

export async function getJobSteps({ repo, jobId }: RpcInput<typeof jobStepsRpc>): Promise<RpcOutput<typeof jobStepsRpc>> {
  const job = await loadJob(repo, jobId);
  return {
    status: job.status,
    conclusion: job.conclusion,
    steps: job.steps.map((step) => ({
      number: step.number,
      name: step.name,
      status: step.status,
      conclusion: step.conclusion,
      seconds: seconds(step.started_at, step.completed_at),
    })),
  };
}

export async function getStepLog({ repo, jobId, step, before }: RpcInput<typeof stepLogRpc>): Promise<RpcOutput<typeof stepLogRpc>> {
  const job = await loadJob(repo, jobId);
  const log = await loadLog(repo, jobId, job.status === "completed");
  const lines = stepLines(log, job.steps, step);
  const page = pageTail(lines, before, LOG_PAGE_LINES);
  return { lines: page.lines, start: page.start, total: lines.length };
}
