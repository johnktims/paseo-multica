// One poll loop per plugin process. Polls every `fastMs` while a client is subscribed and every
// `slowMs` otherwise (so server-side work such as push keeps running with no client), never runs
// two polls at once, and backs off after failures.
//
// While Multica's event stream is up (issue #134, `setStreaming`), the poll is only a consistency
// check (`streamFastMs` / `streamSlowMs`), and the stream's events reach the snapshot through
// `refresh`, which runs one at a time with the polls, so every change goes through the same
// previous-to-next comparison (topics, push) exactly once.

export interface WatcherOptions<S> {
  poll(previous: S | null): Promise<S>;
  // Called after every successful poll or refresh, in order. `previous` is null for the first one.
  onSnapshot(previous: S | null, next: S): void | Promise<void>;
  // Called when the error state changes: a message after a failure, null after a recovery.
  onError(message: string | null): void;
  fastMs?: number;
  slowMs?: number;
  streamFastMs?: number;
  streamSlowMs?: number;
  maxBackoffMs?: number;
  timers?: { set(run: () => void, ms: number): unknown; clear(handle: unknown): void; now(): number };
}

const realTimers = {
  set: (run: () => void, ms: number) => setTimeout(run, ms),
  clear: (handle: unknown) => clearTimeout(handle as ReturnType<typeof setTimeout>),
  now: () => Date.now(),
};

// How soon a poll runs after a speed-up (a new subscriber, the stream going down, a resync).
const SOON_MS = 1_000;

export class Watcher<S> {
  private readonly options: Required<WatcherOptions<S>>;
  private previous: S | null = null;
  private timer: unknown = null;
  private dueAt = 0;
  private running = false;
  private stopped = true;
  private fast = false;
  private streaming = false;
  private failures = 0;
  // Polls and refreshes run one after another on this chain.
  private queue: Promise<void> = Promise.resolve();
  lastError: { message: string; at: number } | null = null;

  constructor(options: WatcherOptions<S>) {
    this.options = { fastMs: 10_000, slowMs: 60_000, streamFastMs: 60_000, streamSlowMs: 120_000, maxBackoffMs: 5 * 60_000, timers: realTimers, ...options };
  }

  start(): void {
    if (!this.stopped) return;
    this.stopped = false;
    this.schedule(0);
  }

  stop(): void {
    this.stopped = true;
    if (this.timer !== null) this.options.timers.clear(this.timer);
    this.timer = null;
  }

  // Switch between the subscribed and unsubscribed pace. Speeding up polls soon instead of
  // waiting out a long idle delay.
  setFast(fast: boolean): void {
    if (fast === this.fast) return;
    this.fast = fast;
    if (fast) this.soon();
  }

  // The event stream came up (`true`: poll once now, the resync, then only as a consistency check)
  // or went down (`false`: the normal pace again, starting with a poll now).
  setStreaming(streaming: boolean): void {
    if (streaming === this.streaming) return;
    this.streaming = streaming;
    // The server answered the stream, so a poll backing off after failures goes now as well.
    if (streaming && this.failures > 0 && !this.running) this.schedule(Math.min(SOON_MS, this.interval), true);
    else this.pollNow();
  }

  get isStreaming(): boolean {
    return this.streaming;
  }

  // A poll right away (well, within SOON_MS), unless one is running or failures are backing off.
  pollNow(): void {
    if (this.stopped || this.running || this.failures > 0) return;
    this.schedule(Math.min(SOON_MS, this.interval), true);
  }

  get interval(): number {
    if (this.streaming) return this.fast ? this.options.streamFastMs : this.options.streamSlowMs;
    return this.fast ? this.options.fastMs : this.options.slowMs;
  }

  // Changes the snapshot from outside a poll (the stream's events): `update` gets the latest
  // snapshot and returns the next one (or null for no change), after any poll in flight. Before the
  // first poll there is nothing to compare with, and that poll will see the change anyway.
  refresh(update: (previous: S) => Promise<S | null> | S | null): Promise<void> {
    return this.exclusive(async () => {
      if (this.stopped || this.previous === null) return;
      const previous = this.previous;
      let next: S | null;
      try {
        next = await update(previous);
      } catch (error) {
        console.error(`[multica] live refresh failed: ${(error as Error).message}`);
        return;
      }
      if (next === null || this.stopped || this.previous !== previous) return;
      this.previous = next;
      try {
        await this.options.onSnapshot(previous, next);
      } catch (error) {
        console.error(`[multica] live refresh failed: ${(error as Error).message}`);
      }
    });
  }

  private exclusive(run: () => Promise<void>): Promise<void> {
    const result = this.queue.then(run, run);
    this.queue = result.catch(() => {});
    return result;
  }

  private soon(): void {
    if (this.stopped || this.running || this.failures > 0) return;
    const wanted = this.options.timers.now() + this.interval;
    if (this.dueAt > wanted) this.schedule(Math.min(SOON_MS, this.interval));
  }

  private delay(): number {
    if (this.failures === 0) return this.interval;
    return Math.min(this.interval * 2 ** this.failures, this.options.maxBackoffMs);
  }

  // `earlier`: only move the next poll forward, never put it off.
  private schedule(ms: number, earlier = false): void {
    if (this.stopped) return;
    const at = this.options.timers.now() + ms;
    if (earlier && this.timer !== null && this.dueAt <= at) return;
    if (this.timer !== null) this.options.timers.clear(this.timer);
    this.dueAt = at;
    this.timer = this.options.timers.set(() => {
      this.timer = null;
      void this.tick();
    }, ms);
  }

  private async tick(): Promise<void> {
    if (this.running || this.stopped) return;
    this.running = true;
    try {
      await this.exclusive(() => this.pollOnce());
    } finally {
      this.running = false;
      this.schedule(this.delay());
    }
  }

  private async pollOnce(): Promise<void> {
    if (this.stopped) return;
    try {
      const next = await this.options.poll(this.previous);
      if (this.stopped) return;
      const previous = this.previous;
      this.previous = next;
      if (this.failures > 0 || this.lastError) {
        this.failures = 0;
        this.lastError = null;
        this.options.onError(null);
      }
      await this.options.onSnapshot(previous, next);
    } catch (error) {
      if (this.stopped) return;
      this.failures += 1;
      const message = (error as Error).message || String(error);
      const changed = this.lastError?.message !== message;
      this.lastError = { message, at: this.options.timers.now() };
      if (changed) this.options.onError(message);
    }
  }
}
