// The ticket command prompt's pure parts (issue #62): the runs kept per ticket, what each server
// event does to a run, and the text helpers for showing output.
import type { CommandEvent } from "../shared/contracts";

export const RUNS_KEPT = 5;
export const OUTPUT_CAP = 200 * 1024;

export interface CommandRun {
  id: string;
  command: string;
  status: "starting" | "running" | "done" | "failed";
  output: string;
  // Characters dropped over the whole run, before what `output` holds.
  dropped: number;
  dir: string | null;
  // Local clock times; null until the server said.
  deadlineAt: number | null;
  limitAt: number | null;
  startedAt: number;
  code: number | null;
  signal: string | null;
  durationMs: number | null;
  truncated: boolean;
  timedOut: boolean;
  stopped: boolean;
  // Why it couldn't start or the connection dropped.
  error: string | null;
}

export function newRun(id: string, command: string, now: number): CommandRun {
  return { id, command, status: "starting", output: "", dropped: 0, dir: null, deadlineAt: null, limitAt: null, startedAt: now, code: null, signal: null, durationMs: null, truncated: false, timedOut: false, stopped: false, error: null };
}

function appendOutput(run: CommandRun, text: string, dropped: number): CommandRun {
  let output = run.output + text;
  let lost = run.dropped + dropped;
  if (output.length > OUTPUT_CAP) {
    lost += output.length - OUTPUT_CAP;
    output = output.slice(output.length - OUTPUT_CAP);
  }
  return { ...run, output, dropped: lost, truncated: run.truncated || lost > 0 };
}

export function applyEvent(run: CommandRun, event: CommandEvent, now: number): CommandRun {
  switch (event.type) {
    case "started":
      return { ...run, status: "running", dir: event.dir, deadlineAt: now + event.remainingMs, limitAt: now + event.maxRemainingMs };
    case "output":
      return appendOutput(run, event.text, event.dropped);
    case "deadline":
      return { ...run, deadlineAt: now + event.remainingMs, limitAt: now + event.maxRemainingMs };
    case "exit":
      return {
        ...run,
        status: "done",
        code: event.code,
        signal: event.signal,
        durationMs: event.durationMs,
        truncated: run.truncated || event.truncated,
        timedOut: event.timedOut,
        stopped: event.stopped,
        deadlineAt: null,
        limitAt: null,
      };
  }
}

export function failRun(run: CommandRun, error: string): CommandRun {
  return run.status === "done" ? run : { ...run, status: "failed", error, deadlineAt: null, limitAt: null };
}

// Newest last, at most RUNS_KEPT.
export function keepRuns(runs: CommandRun[], next: CommandRun): CommandRun[] {
  const index = runs.findIndex((run) => run.id === next.id);
  const updated = index >= 0 ? runs.map((run, i) => (i === index ? next : run)) : [...runs, next];
  return updated.slice(-RUNS_KEPT);
}

// Colour and cursor codes, and other escape sequences, removed.
// eslint-disable-next-line no-control-regex
const ANSI = /\u001b\[[0-?]*[ -/]*[@-~]|\u001b\][^\u0007\u001b]*(?:\u0007|\u001b\\)|\u001b[@-Z\\-_]/g;
export function stripAnsi(text: string): string {
  return text.replace(ANSI, "");
}

// Output as lines to show: escape codes gone, a carriage return rewrites its line (progress bars),
// and the trailing newline doesn't make an empty last line.
export function outputLines(text: string): string[] {
  const clean = stripAnsi(text);
  const lines = clean.split("\n").map((line) => {
    const trimmed = line.endsWith("\r") ? line.slice(0, -1) : line;
    const at = trimmed.lastIndexOf("\r");
    return at >= 0 ? trimmed.slice(at + 1) : trimmed;
  });
  if (lines.length > 1 && lines[lines.length - 1] === "") lines.pop();
  return lines;
}

// The directory as a short header: its last few parts.
export function shortDir(path: string, parts = 3): string {
  const segments = path.split("/").filter(Boolean);
  return segments.length > parts ? `…/${segments.slice(-parts).join("/")}` : path;
}

// Remembered commands, newest first, without repeats.
export function rememberCommand(history: string[], command: string, max: number): string[] {
  const text = command.trim();
  if (!text) return history;
  return [text, ...history.filter((item) => item !== text)].slice(0, max);
}

export function formatCountdown(ms: number): string {
  const total = Math.max(0, Math.ceil(ms / 1000));
  const minutes = Math.floor(total / 60);
  const seconds = total % 60;
  return `${minutes}:${String(seconds).padStart(2, "0")}`;
}

export function exitSummary(run: CommandRun): string {
  if (run.status === "failed") return run.error ?? "Couldn't run the command";
  if (run.status !== "done") return "Running";
  const time = run.durationMs === null ? "" : ` · ${run.durationMs < 1000 ? `${run.durationMs} ms` : `${(run.durationMs / 1000).toFixed(1)} s`}`;
  const what = run.timedOut ? "Timed out" : run.stopped ? "Stopped" : run.signal ? `Killed (${run.signal})` : `Exit ${run.code}`;
  return `${what}${time}${run.truncated ? " · output truncated" : ""}`;
}
