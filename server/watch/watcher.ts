// One poll loop per plugin process. Polls every `fastMs` while a client is subscribed and every
// `slowMs` otherwise (so server-side work such as push keeps running with no client), never runs
// two polls at once, and backs off after failures.

export interface WatcherOptions<S> {
  poll(previous: S | null): Promise<S>;
  // Called after every successful poll, in order. `previous` is null for the first one.
  onSnapshot(previous: S | null, next: S): void | Promise<void>;
  // Called when the error state changes: a message after a failure, null after a recovery.
  onError(message: string | null): void;
  fastMs?: number;
  slowMs?: number;
  maxBackoffMs?: number;
  timers?: { set(run: () => void, ms: number): unknown; clear(handle: unknown): void; now(): number };
}

const realTimers = {
  set: (run: () => void, ms: number) => setTimeout(run, ms),
  clear: (handle: unknown) => clearTimeout(handle as ReturnType<typeof setTimeout>),
  now: () => Date.now(),
};

export class Watcher<S> {
  private readonly options: Required<WatcherOptions<S>>;
  private previous: S | null = null;
  private timer: unknown = null;
  private dueAt = 0;
  private running = false;
  private stopped = true;
  private fast = false;
  private failures = 0;
  lastError: { message: string; at: number } | null = null;

  constructor(options: WatcherOptions<S>) {
    this.options = { fastMs: 10_000, slowMs: 60_000, maxBackoffMs: 5 * 60_000, timers: realTimers, ...options };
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
    if (!fast || this.stopped || this.running || this.failures > 0) return;
    const wanted = this.options.timers.now() + this.options.fastMs;
    if (this.dueAt > wanted) this.schedule(Math.min(1_000, this.options.fastMs));
  }

  get interval(): number {
    return this.fast ? this.options.fastMs : this.options.slowMs;
  }

  private delay(): number {
    if (this.failures === 0) return this.interval;
    return Math.min(this.interval * 2 ** this.failures, this.options.maxBackoffMs);
  }

  private schedule(ms: number): void {
    if (this.stopped) return;
    if (this.timer !== null) this.options.timers.clear(this.timer);
    this.dueAt = this.options.timers.now() + ms;
    this.timer = this.options.timers.set(() => {
      this.timer = null;
      void this.tick();
    }, ms);
  }

  private async tick(): Promise<void> {
    if (this.running || this.stopped) return;
    this.running = true;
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
    } finally {
      this.running = false;
      this.schedule(this.delay());
    }
  }
}
