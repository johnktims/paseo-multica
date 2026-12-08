import assert from "node:assert/strict";
import { test } from "node:test";
import { applyEvent, exitSummary, failRun, formatCountdown, keepRuns, newRun, OUTPUT_CAP, outputLines, rememberCommand, RUNS_KEPT, shortDir, stripAnsi } from "./command-model.ts";

test("a run follows the server's events, with deadlines on the local clock", () => {
  let run = newRun("1", "pwd", 1000);
  run = applyEvent(run, { type: "started", dir: "/w/run", shell: "/bin/sh", remainingMs: 120_000, maxRemainingMs: 900_000 }, 5000);
  assert.equal(run.status, "running");
  assert.equal(run.deadlineAt, 125_000);
  run = applyEvent(run, { type: "output", text: "a\n", dropped: 0 }, 6000);
  run = applyEvent(run, { type: "deadline", remainingMs: 300_000, maxRemainingMs: 800_000 }, 7000);
  assert.equal(run.deadlineAt, 307_000);
  run = applyEvent(run, { type: "exit", code: 0, signal: null, durationMs: 1500, truncated: false, timedOut: false, stopped: false }, 8000);
  assert.equal(run.output, "a\n");
  assert.equal(run.deadlineAt, null);
  assert.equal(exitSummary(run), "Exit 0 · 1.5 s");
  assert.equal(failRun(run, "gone"), run);
});

test("output past the cap keeps the tail and marks the run truncated", () => {
  let run = newRun("1", "yes", 0);
  run = applyEvent(run, { type: "output", text: "x".repeat(OUTPUT_CAP), dropped: 0 }, 0);
  run = applyEvent(run, { type: "output", text: "tail", dropped: 10 }, 0);
  assert.equal(run.output.length, OUTPUT_CAP);
  assert.ok(run.output.endsWith("tail"));
  assert.equal(run.dropped, 14);
  assert.equal(run.truncated, true);
});

test("summaries for stopped, timed out and failed runs", () => {
  const base = { ...newRun("1", "sleep 9", 0), status: "done" as const, durationMs: 200 };
  assert.equal(exitSummary({ ...base, stopped: true }), "Stopped · 200 ms");
  assert.equal(exitSummary({ ...base, timedOut: true, truncated: true }), "Timed out · 200 ms · output truncated");
  assert.equal(exitSummary(failRun(newRun("2", "x", 0), "Running commands is off")), "Running commands is off");
});

test("keeps the last few runs, replacing one by id", () => {
  let runs = [] as ReturnType<typeof newRun>[];
  for (let i = 0; i < RUNS_KEPT + 2; i += 1) runs = keepRuns(runs, newRun(String(i), "c", i));
  assert.equal(runs.length, RUNS_KEPT);
  assert.equal(runs[0]!.id, "2");
  runs = keepRuns(runs, { ...runs[0]!, command: "changed" });
  assert.equal(runs[0]!.command, "changed");
});

test("output lines: escape codes stripped, carriage returns rewrite a line", () => {
  assert.equal(stripAnsi("\u001b[31mred\u001b[0m \u001b]0;title\u0007ok"), "red ok");
  assert.deepEqual(outputLines("a\r\n10%\r50%\r100%\nlast\n"), ["a", "100%", "last"]);
  assert.deepEqual(outputLines(""), [""]);
});

test("short directory, history and countdown", () => {
  assert.equal(shortDir("/tmp/dev/multica-runs/lumen/00000001/workdir"), "…/lumen/00000001/workdir");
  assert.equal(shortDir("/srv/app"), "/srv/app");
  assert.deepEqual(rememberCommand(["git status", "ls"], " ls ", 20), ["ls", "git status"]);
  assert.deepEqual(rememberCommand(["a", "b"], "c", 2), ["c", "a"]);
  assert.deepEqual(rememberCommand(["a"], "  ", 2), ["a"]);
  assert.equal(formatCountdown(119_001), "2:00");
  assert.equal(formatCountdown(61_000), "1:01");
  assert.equal(formatCountdown(-5), "0:00");
});
