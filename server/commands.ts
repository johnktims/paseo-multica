// Running one command in a ticket's run directory (issue #62).
//
// The trust boundary: the client sends a ticket id and the command text the user typed. The
// working directory comes from the server's own lookup of the ticket's latest run (workdirs.ts:
// a run whose runtime belongs to this host's Multica daemon, a directory that exists, realpath'd),
// never from the client. The command runs non-interactively as the daemon's user, through that
// user's login shell (`$SHELL -lc`, or /bin/sh), with stdin closed, in its own process group. One
// command per ticket per connection at a time; a timeout (2 minutes, "Keep running" moves it up to
// 15 minutes from the start), Stop (SIGTERM to the group, SIGKILL 3 s later), and an output cap
// (the last ~200 KB) bound it. The subscriber going away, or the plugin stopping, kills it. The
// plugin log gets the ticket, exit status and duration, never the command or its output.
import { spawn, type ChildProcess } from "node:child_process";
import { accessSync, constants } from "node:fs";
import { isAbsolute } from "node:path";
import type { CommandEvent } from "../shared/contracts.ts";

export interface CommandLimits {
  timeoutMs: number;
  // How far "Keep running" can push the timeout, measured from the start.
  maxMs: number;
  // How much one "Keep running" adds.
  extendMs: number;
  // Characters of output kept and sent; older output is dropped.
  capChars: number;
  // Between SIGTERM and SIGKILL.
  killGraceMs: number;
  // Output is sent at most this often.
  flushMs: number;
}

export const LIMITS: CommandLimits = {
  timeoutMs: 2 * 60_000,
  maxMs: 15 * 60_000,
  extendMs: 5 * 60_000,
  capChars: 200 * 1024,
  killGraceMs: 3_000,
  flushMs: 100,
};

// Hints for tools that would otherwise wait for a terminal or a password, or page their output.
// CI is not set: it changes what some tools do beyond their output.
export const COMMAND_ENV: Record<string, string> = {
  TERM: "dumb",
  NO_COLOR: "1",
  PAGER: "cat",
  GIT_PAGER: "cat",
  GIT_TERMINAL_PROMPT: "0",
};

// The daemon user's shell, when it is an absolute path to something executable; else /bin/sh.
export function loginShell(env: NodeJS.ProcessEnv = process.env, canRun: (path: string) => boolean = executable): string {
  const shell = env.SHELL;
  return shell && isAbsolute(shell) && !/[\0\n\r]/.test(shell) && canRun(shell) ? shell : "/bin/sh";
}

function executable(path: string): boolean {
  try {
    accessSync(path, constants.X_OK);
    return true;
  } catch {
    return false;
  }
}

// The last `cap` characters of a stream, and how many were dropped before them.
export class OutputTail {
  private text = "";
  dropped = 0;
  private readonly cap: number;
  constructor(cap: number) {
    this.cap = cap;
  }
  push(chunk: string) {
    this.text += chunk;
    if (this.text.length > this.cap) {
      this.dropped += this.text.length - this.cap;
      this.text = this.text.slice(this.text.length - this.cap);
    }
  }
  take(): { text: string; dropped: number } {
    const out = { text: this.text, dropped: this.dropped };
    this.text = "";
    this.dropped = 0;
    return out;
  }
  get size() {
    return this.text.length;
  }
}

export interface RunInput {
  key: string;
  // For the log: the ticket key, or its id.
  label: string;
  cwd: string;
  command: string;
  emit(event: CommandEvent): Promise<void> | void;
  signal?: AbortSignal;
}

interface Running {
  child: ChildProcess;
  startedAt: number;
  deadline: number;
  limitAt: number;
  timer: ReturnType<typeof setTimeout>;
  stop(reason: "stopped" | "timeout" | "gone"): void;
  pushDeadline(): void;
}

export class CommandRunner {
  private readonly running = new Map<string, Running>();
  private readonly reserved = new Set<string>();

  private readonly limits: CommandLimits;
  private readonly shell: () => string;
  private readonly log: (line: string) => void;

  constructor(limits: CommandLimits = LIMITS, shell: () => string = () => loginShell(), log: (line: string) => void = (line) => console.log(line)) {
    this.limits = limits;
    this.shell = shell;
    this.log = log;
  }

  isBusy(key: string): boolean {
    return this.running.has(key) || this.reserved.has(key);
  }

  // Holds the ticket's slot while its directory is looked up, so two Runs can't both start.
  reserve(key: string): boolean {
    if (this.isBusy(key)) return false;
    this.reserved.add(key);
    return true;
  }

  release(key: string) {
    this.reserved.delete(key);
  }

  stop(key: string): boolean {
    const run = this.running.get(key);
    if (!run) return false;
    run.stop("stopped");
    return true;
  }

  extend(key: string): { remainingMs: number; maxRemainingMs: number } | null {
    const run = this.running.get(key);
    if (!run) return null;
    const now = Date.now();
    run.deadline = Math.min(run.limitAt, Math.max(run.deadline, now) + this.limits.extendMs);
    clearTimeout(run.timer);
    run.timer = setTimeout(() => run.stop("timeout"), run.deadline - now);
    run.pushDeadline();
    return { remainingMs: run.deadline - now, maxRemainingMs: run.limitAt - now };
  }

  // Kills everything at once, for the plugin stopping.
  stopAll() {
    for (const run of this.running.values()) {
      clearTimeout(run.timer);
      killGroup(run.child, "SIGKILL");
    }
  }

  // Runs the command and resolves once it has exited and its last output was sent.
  run(input: RunInput): Promise<void> {
    const { key, cwd, command, emit } = input;
    this.reserved.delete(key);
    if (this.running.has(key)) return Promise.reject(new Error("A command is already running on this ticket"));
    const limits = this.limits;
    const shell = this.shell();
    const startedAt = Date.now();
    // `exec` keeps one process for the shell, and 2>&1 merges stderr into stdout in the order written.
    const child = spawn("/bin/sh", ["-c", 'exec "$0" -lc "$1" 2>&1', shell, command], {
      cwd,
      detached: true,
      stdio: ["ignore", "pipe", "pipe"],
      env: { ...process.env, ...COMMAND_ENV },
    });
    const tail = new OutputTail(limits.capChars);
    let truncated = false;
    let reason: "stopped" | "timeout" | "gone" | null = null;
    let killTimer: ReturnType<typeof setTimeout> | null = null;
    let sending: Promise<void> = Promise.resolve();
    let flushTimer: ReturnType<typeof setTimeout> | null = null;

    const send = (event: CommandEvent) => {
      sending = sending.then(() => emit(event)).catch(() => {});
      return sending;
    };
    const flush = () => {
      flushTimer = null;
      if (tail.size === 0 && tail.dropped === 0) return;
      const chunk = tail.take();
      if (chunk.dropped > 0) truncated = true;
      void send({ type: "output", ...chunk });
    };
    const onData = (data: string) => {
      tail.push(data);
      if (tail.dropped > 0) truncated = true;
      // Waits for the previous event to leave, so a slow client gets the tail rather than a backlog.
      flushTimer ??= setTimeout(() => void sending.then(flush), limits.flushMs);
    };
    child.stdout?.setEncoding("utf8").on("data", onData);
    child.stderr?.setEncoding("utf8").on("data", onData);

    const entry: Running = {
      child,
      startedAt,
      deadline: startedAt + limits.timeoutMs,
      limitAt: startedAt + limits.maxMs,
      timer: setTimeout(() => entry.stop("timeout"), limits.timeoutMs),
      stop: (why) => {
        if (reason) return;
        reason = why;
        clearTimeout(entry.timer);
        killGroup(child, "SIGTERM");
        killTimer = setTimeout(() => killGroup(child, "SIGKILL"), limits.killGraceMs);
      },
      pushDeadline: () => {
        const now = Date.now();
        void send({ type: "deadline", remainingMs: entry.deadline - now, maxRemainingMs: entry.limitAt - now });
      },
    };
    this.running.set(key, entry);
    void send({ type: "started", dir: cwd, shell, remainingMs: limits.timeoutMs, maxRemainingMs: limits.maxMs });
    const onAbort = () => entry.stop("gone");
    if (input.signal?.aborted) onAbort();
    else input.signal?.addEventListener("abort", onAbort, { once: true });

    return new Promise<void>((resolve) => {
      let finished = false;
      const finish = (code: number | null, signal: string | null) => {
        if (finished) return;
        finished = true;
        clearTimeout(entry.timer);
        if (killTimer) clearTimeout(killTimer);
        // Anything the command left behind in its group goes too.
        killGroup(child, "SIGKILL");
        input.signal?.removeEventListener("abort", onAbort);
        if (flushTimer) clearTimeout(flushTimer);
        flushTimer = null;
        flush();
        const durationMs = Date.now() - startedAt;
        this.running.delete(key);
        const status = signal ? `signal ${signal}` : `exit ${code}`;
        const why = reason === "timeout" ? ", timed out" : reason === "stopped" ? ", stopped" : reason === "gone" ? ", client went away" : "";
        this.log(`[multica] command on ${input.label}: ${status} after ${(durationMs / 1000).toFixed(1)}s${truncated ? ", output truncated" : ""}${why}`);
        void send({ type: "exit", code, signal, durationMs, truncated, timedOut: reason === "timeout", stopped: reason === "stopped" || reason === "gone" }).then(() => resolve());
      };
      child.on("error", (error) => {
        tail.push(`${error.message}\n`);
        finish(null, null);
      });
      let exited: { code: number | null; signal: string | null } | null = null;
      child.on("exit", (code, signal) => {
        exited = { code, signal };
        // A background process still holding the output open: don't wait for it.
        setTimeout(() => finish(code, signal), 1_000).unref?.();
      });
      child.on("close", (code, signal) => finish(exited?.code ?? code, exited?.signal ?? signal));
    });
  }
}

function killGroup(child: ChildProcess, signal: NodeJS.Signals) {
  if (!child.pid) return;
  try {
    process.kill(-child.pid, signal);
  } catch {
    // Already gone.
  }
}
