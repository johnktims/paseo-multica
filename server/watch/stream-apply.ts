// Feeds one connection's stream frames (issue #134) into the plugin: ticket rows straight into the
// ticket copy, and the rest as one coalesced refresh of the watcher's snapshot (`inbox list`, the
// task snapshot, the chat list: only the parts the frames touched), whose comparison with the
// previous snapshot announces the topics and runs the push hooks, exactly as a poll would. Comments
// and timeline entries aren't in the snapshot, so their `issue:<id>` topic goes out directly.
import { forgetNames, issueStore } from "../issue-store.ts";
import type { RawIssue } from "../issues.ts";
import { planFrame, SeenKeys, type StreamFrame } from "./stream-events.ts";
import type { StreamParts } from "./snapshot.ts";

export interface ApplyDeps {
  key: string;
  // Runs `run` inside the connection (CLI flags, API config).
  within<T>(run: () => T): T;
  // Reads the parts again and hands the next snapshot to the watcher.
  refresh(parts: StreamParts): Promise<void>;
  // Topics for this connection's subscribers.
  send(topics: string[]): void;
  delayMs?: number;
  timers?: { set(run: () => void, ms: number): unknown; clear(handle: unknown): void };
}

// Frames that arrive within this long of each other go out as one refresh.
export const COALESCE_MS = 40;

const realTimers = {
  set: (run: () => void, ms: number) => setTimeout(run, ms),
  clear: (handle: unknown) => clearTimeout(handle as ReturnType<typeof setTimeout>),
};

export class StreamApplier {
  private readonly seen = new SeenKeys();
  private parts: StreamParts = {};
  private topics = new Set<string>();
  private timer: unknown = null;
  private flushing: Promise<void> = Promise.resolve();
  // Frames applied and dropped as repeats (the harness and perf read these).
  applied = 0;
  repeats = 0;

  private readonly deps: ApplyDeps;
  constructor(deps: ApplyDeps) {
    this.deps = deps;
  }

  frame(frame: StreamFrame): void {
    const plan = planFrame(frame);
    if (!plan) return;
    if (plan.key !== null && !this.seen.add(plan.key)) {
      this.repeats += 1;
      return;
    }
    this.applied += 1;
    const { key } = this.deps;
    if (plan.issue) {
      this.deps.within(() => issueStore.upsert(key, plan.issue as RawIssue));
      // The snapshot's `updated` announces `issues` and `issue:<id>` unless a poll saw it already.
      (this.parts.updated ??= {})[plan.issue.id] = plan.issue.updated_at ?? "";
    } else {
      if (plan.removed) issueStore.remove(key, plan.removed);
      if (plan.labels) issueStore.amend(key, plan.labels.issueId, { labels: plan.labels.labels as RawIssue["labels"], ...(plan.labels.revision !== null ? { revision: plan.labels.revision } : {}) });
      for (const topic of plan.topics) this.topics.add(topic);
    }
    if (plan.names) this.deps.within(() => forgetNames());
    if (plan.inbox) this.parts.inbox = true;
    if (plan.runs) this.parts.runs = true;
    if (plan.chats) this.parts.chats = true;
    if (this.timer === null) this.timer = (this.deps.timers ?? realTimers).set(() => void this.flush(), this.deps.delayMs ?? COALESCE_MS);
  }

  // Sends what is pending now (the tests call it instead of waiting).
  flush(): Promise<void> {
    if (this.timer !== null) (this.deps.timers ?? realTimers).clear(this.timer);
    this.timer = null;
    const parts = this.parts;
    const topics = [...this.topics];
    this.parts = {};
    this.topics = new Set();
    if (topics.length) this.deps.send(topics.sort());
    if (!parts.inbox && !parts.runs && !parts.chats && !parts.updated) return this.flushing;
    this.flushing = this.flushing.then(() => this.deps.refresh(parts)).catch((error: Error) => console.error(`[multica] stream refresh failed: ${error.message}`));
    return this.flushing;
  }

  stop(): void {
    if (this.timer !== null) (this.deps.timers ?? realTimers).clear(this.timer);
    this.timer = null;
  }
}
