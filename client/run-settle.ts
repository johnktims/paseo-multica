// A run that finishes while its live row is on screen settles instead of vanishing (issue #104): for
// `duration.settle` its row stays, showing a tick (completed) or a cross (failed, stopped), then folds
// away. Pure, so the timeline keeps one rule: a settling run is drawn where its live row was.
import type { RunEntry } from "../shared/contracts.ts";
import { duration } from "./motion.ts";
import { isActive } from "./ticket-timeline.ts";

export type Settled = "completed" | "failed" | "cancelled";

export function settledAs(status: string): Settled {
  return status === "completed" ? "completed" : status === "cancelled" ? "cancelled" : "failed";
}

export interface SettleMemory {
  // Runs seen in flight.
  active: Set<string>;
  // When each run that was in flight was first seen finished.
  finishedAt: Map<string, number>;
}

export function settleMemory(): SettleMemory {
  return { active: new Set(), finishedAt: new Map() };
}

// The runs for the timeline: a run seen in flight that has since finished is passed on as still in
// flight (so it keeps its live row) for `duration.settle`, and named in `settling` with how it ended.
// `next` is the soonest time the result changes (a settle ending), or null.
export function settleRuns(memory: SettleMemory, runs: readonly RunEntry[], now: number, hold = duration.settle): { runs: RunEntry[]; settling: Map<string, Settled>; next: number | null } {
  const settling = new Map<string, Settled>();
  let next: number | null = null;
  const out = runs.map((run) => {
    if (isActive(run)) {
      memory.active.add(run.id);
      memory.finishedAt.delete(run.id);
      return run;
    }
    if (!memory.active.has(run.id)) return run;
    // Never started: a queued run taken back just goes.
    const since = memory.finishedAt.get(run.id) ?? now;
    memory.finishedAt.set(run.id, since);
    if (now - since >= hold || !run.startedAt) {
      memory.active.delete(run.id);
      memory.finishedAt.delete(run.id);
      return run;
    }
    settling.set(run.id, settledAs(run.status));
    next = next === null ? since + hold : Math.min(next, since + hold);
    return { ...run, status: "running" };
  });
  return { runs: out, settling, next };
}
