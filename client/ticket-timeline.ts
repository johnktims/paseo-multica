// Pure model of the ticket page's Activity section: comments, system events and runs merged in
// time order, runs of consecutive events grouped, and the small formatting the live run row needs.
import type { ActivityEvent, RunEntry, Thread } from "../shared/contracts.ts";
import { formatTime } from "./format.ts";

export const ACTIVE_RUN_STATUSES = ["queued", "dispatched", "running", "waiting_local_directory"];

export function isActive(run: RunEntry): boolean {
  return ACTIVE_RUN_STATUSES.includes(run.status);
}

// A single muted line: a field change, or a finished run (which can expand to its transcript).
export type TimelineLine =
  | { kind: "event"; id: string; at: string; event: ActivityEvent }
  | { kind: "run"; id: string; at: string; run: RunEntry };

export type TimelineItem =
  // `live`: runs in flight that a comment in this thread started. They show right under that
  // comment, as Multica does, not at the end of the page.
  | { kind: "thread"; id: string; at: string; thread: Thread; live: RunEntry[] }
  | { kind: "live"; id: string; at: string; run: RunEntry }
  | { kind: "lines"; id: string; lines: TimelineLine[]; collapsed: boolean };

// What drawing an item costs, in plain comments' worth, for the size of the page's first draw
// (client/progressive.ts). Paseo's Markdown draws each line of a code block as dozens of nodes, so a
// comment with a 20-line block costs as much as a screen of plain ones; everything else costs one.
export const CODE_LINE_WEIGHT = 0.75;

export function commentWeight(content: string): number {
  let code = 0;
  let inFence = false;
  for (const line of content.split("\n")) {
    if (/^\s*(```|~~~)/.test(line)) inFence = !inFence;
    else if (inFence) code++;
  }
  return 1 + code * CODE_LINE_WEIGHT;
}

export function itemWeight(item: TimelineItem): number {
  if (item.kind !== "thread") return 1;
  return [item.thread.root, ...item.thread.replies].reduce((sum, comment) => sum + commentWeight(comment.content), 0);
}

// Groups of at least this many lines start collapsed into "N activities", except the newest group.
export const COLLAPSE_MIN = 2;

export function buildTimeline(threads: Thread[], events: ActivityEvent[], runs: RunEntry[]): TimelineItem[] {
  type Entry = { at: string; order: number; item: Exclude<TimelineItem, { kind: "lines" }> | TimelineLine };
  const entries: Entry[] = [];
  const threadOf = new Map<string, string>();
  for (const thread of threads) for (const comment of [thread.root, ...thread.replies]) threadOf.set(comment.id, thread.root.id);
  const liveIn = new Map<string, RunEntry[]>();
  for (const run of runs) {
    const home = isActive(run) && run.triggerCommentId ? threadOf.get(run.triggerCommentId) : undefined;
    if (home) liveIn.set(home, [...(liveIn.get(home) ?? []), run]);
  }
  for (const thread of threads) {
    entries.push({ at: thread.root.createdAt, order: 1, item: { kind: "thread", id: thread.root.id, at: thread.root.createdAt, thread, live: liveIn.get(thread.root.id) ?? [] } });
  }
  for (const event of events) entries.push({ at: event.at, order: 0, item: { kind: "event", id: event.id, at: event.at, event } });
  for (const run of runs) {
    if (isActive(run) && run.triggerCommentId && threadOf.has(run.triggerCommentId)) continue;
    if (isActive(run)) entries.push({ at: run.createdAt, order: 2, item: { kind: "live", id: run.id, at: run.createdAt, run } });
    // A queued run cancelled before it started (a comment taken back or moved into the running turn,
    // issue #188) did nothing worth a line; the execution log still lists it.
    else if (run.status !== "queued" && !(run.status === "cancelled" && !run.startedAt)) {
      const at = run.completedAt ?? run.startedAt ?? run.createdAt;
      entries.push({ at, order: 0, item: { kind: "run", id: run.id, at, run } });
    }
  }
  entries.sort((a, b) => a.at.localeCompare(b.at) || a.order - b.order);

  const items: TimelineItem[] = [];
  let group: TimelineLine[] = [];
  const flush = () => {
    if (group.length) items.push({ kind: "lines", id: `lines-${group[0]!.id}`, lines: group, collapsed: group.length >= COLLAPSE_MIN });
    group = [];
  };
  for (const { item } of entries) {
    if (item.kind === "event" || item.kind === "run") group.push(item);
    else {
      flush();
      items.push(item);
    }
  }
  flush();
  // The newest group stays open: that is what just happened.
  for (let index = items.length - 1; index >= 0; index--) {
    const item = items[index]!;
    if (item.kind === "lines") {
      items[index] = { ...item, collapsed: false };
      break;
    }
  }
  return items;
}

export function formatElapsed(ms: number): string {
  const seconds = Math.max(0, Math.floor(ms / 1000));
  if (seconds < 60) return `${seconds}s`;
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return `${minutes}m ${seconds % 60}s`;
  const hours = Math.floor(minutes / 60);
  return `${hours}h ${minutes % 60}m`;
}

export function formatTokens(tokens: number): string {
  if (tokens < 1000) return `${tokens} tokens`;
  if (tokens < 1_000_000) return `${(tokens / 1000).toFixed(tokens < 10_000 ? 1 : 0)}k tokens`;
  return `${(tokens / 1_000_000).toFixed(1)}M tokens`;
}

export interface RunRowModel {
  state: "running" | "queued" | "waiting";
  elapsed: string | null;
  step: string;
}

// The runs in flight that wait on you (issue #157): on a local connection an agent asking for a
// permission is "waiting" (the ticket's activity, issue #96), which its run can't say. The runs of
// that agent, or, when no run carries its name, every run in flight.
export function waitingRunIds(runs: RunEntry[], waitingOn: { agentName?: string } | null): ReadonlySet<string> {
  if (!waitingOn) return NO_RUNS;
  const going = runs.filter((run) => isActive(run) && run.status !== "queued");
  const named = going.filter((run) => run.agentName === waitingOn.agentName);
  return new Set((named.length ? named : going).map((run) => run.id));
}

const NO_RUNS: ReadonlySet<string> = new Set();

export const WAITING_HINT = "is waiting for your permission";

// The live run row: a queued run waits for a runtime, one waiting on you is still (no time ticking,
// issue #157), anything else in flight is working.
export function runRowModel(run: RunEntry, now = Date.now(), waiting = false): RunRowModel {
  if (run.status === "queued") return { state: "queued", elapsed: null, step: "Queued" };
  if (waiting) return { state: "waiting", elapsed: null, step: "Waiting for your permission" };
  const started = Date.parse(run.startedAt ?? run.createdAt);
  const fallback = run.status === "dispatched" ? "Starting…" : run.status === "waiting_local_directory" ? "Waiting for the local directory" : "Working…";
  return { state: "running", elapsed: formatElapsed(now - started), step: run.latestStep ?? fallback };
}

// The header chip: "Builder is working", "2 agents working", "Reviewer is queued". Null when idle.
export function workingLabel(runs: RunEntry[]): string | null {
  const active = runs.filter(isActive);
  if (active.length === 0) return null;
  const working = active.filter((run) => run.status !== "queued");
  const agents = (list: RunEntry[]) => [...new Set(list.map((run) => run.agentName))];
  if (working.length === 0) {
    const queued = agents(active);
    return queued.length === 1 ? `${queued[0]} is queued` : `${queued.length} agents queued`;
  }
  const names = agents(working);
  return names.length === 1 ? `${names[0]} is working` : `${names.length} agents working`;
}

// How long a run has taken, or took; null before it starts.
export function runDuration(run: RunEntry, now = Date.now()): string | null {
  if (!run.startedAt) return null;
  const end = run.completedAt ? Date.parse(run.completedAt) : now;
  return formatElapsed(end - Date.parse(run.startedAt));
}

// When an execution log row's run started, or was queued when it hasn't.
export function runTime(run: RunEntry): string {
  return formatTime(run.startedAt ?? run.createdAt);
}

// The rest of an execution log row's second line, after its time: a finished run's duration and
// tokens, or what one in flight is doing. `waiting`: it waits on you for a permission.
export function runDetail(run: RunEntry, now = Date.now(), waiting = false): string | null {
  if (run.status === "queued") return "Queued";
  if (waiting) return "Waiting on you";
  const duration = runDuration(run, now);
  if (isActive(run)) return duration;
  return [duration, run.tokens !== null ? formatTokens(run.tokens) : null].filter(Boolean).join(" · ") || null;
}

// The timeline line for a finished run, after the agent's name.
export function runOutcome(run: RunEntry): string {
  if (run.status === "completed") return "completed a run";
  if (run.status === "failed") return "· run failed";
  if (run.status === "cancelled") return "· run stopped";
  return `· run ${run.status.replace(/_/g, " ")}`;
}

// What Multica did with a comment, from the run it started (`triggerCommentId`): Multica queues a
// new run for each comment that is for an agent (the ticket's agent, one it mentions, or the agent
// a reply answers), behind whatever that agent is doing; a comment is not added to a run already
// going (issue #68). Null once the run is over, or when the comment started none.
// `together`: a local (Paseo) connection, where every comment waiting for an agent reaches it at
// once, as its next turn, rather than one run each.
// `waiting`: the runs waiting on you (waitingRunIds).
export function commentRunHint(commentId: string, runs: RunEntry[], together = false, waiting: ReadonlySet<string> = NO_RUNS): string | null {
  const run = runs.find((candidate) => candidate.triggerCommentId === commentId && isActive(candidate));
  if (!run) return null;
  if (run.status !== "queued") return waiting.has(run.id) ? `${run.agentName} ${WAITING_HINT}` : `${run.agentName} is working on this`;
  if (together) {
    const sameAgent = runs.filter((other) => other !== run && other.agentName === run.agentName);
    const busy = sameAgent.some((other) => isActive(other) && other.status !== "queued");
    if (!busy) return `Queued · waiting for ${run.agentName}`;
    const others = sameAgent.filter((other) => other.status === "queued").length;
    if (others === 0) return `Queued · ${run.agentName} picks this up after the current run`;
    return `Queued · ${run.agentName} gets this after the current run, with ${others} other waiting comment${others === 1 ? "" : "s"}`;
  }
  // Multica's times are to the second; its ids (UUIDv7) break the tie in time order.
  const earlier = (other: RunEntry) => other.createdAt < run.createdAt || (other.createdAt === run.createdAt && other.id < run.id);
  const ahead = runs.filter((other) => other !== run && other.agentName === run.agentName && isActive(other) && earlier(other));
  if (ahead.length === 0) return `Queued · waiting for ${run.agentName}`;
  if (ahead.length === 1 && ahead[0]!.status !== "queued") return `Queued · ${run.agentName} picks this up after the current run`;
  return `Queued · ${run.agentName} picks this up after ${ahead.length} run${ahead.length === 1 ? "" : "s"} ahead of it`;
}
