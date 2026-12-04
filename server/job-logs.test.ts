import assert from "node:assert/strict";
import { test } from "node:test";
import { jobIdFromUrl, pageTail, stepLines } from "./job-logs.ts";

test("reads the job id from an Actions check URL and ignores other URLs", () => {
  assert.equal(jobIdFromUrl("https://github.com/acme/app/actions/runs/47125949591/job/144322260559"), 144322260559);
  assert.equal(jobIdFromUrl("https://ci.example.com/build/7"), null);
  assert.equal(jobIdFromUrl(null), null);
});

const LOG = [
  "\uFEFF2026-12-03T14:22:47.0858200Z Current runner version: '2.338.2'",
  "2026-12-03T14:22:47.9000000Z ##[group]Run actions/checkout@v4",
  "2026-12-03T14:23:05.1000000Z \u001b[36;1mgit fetch\u001b[0m",
  "2026-12-03T14:24:40.0000000Z ##[group]Run pnpm test",
  "2026-12-03T14:30:00.5000000Z FAIL src/a.test.ts",
  "2026-12-03T14:30:01.0000000Z ##[start-action display=(deps) cache;id=x]",
  "2026-12-03T14:30:02.0000000Z ##[endgroup]",
  "2026-12-03T14:34:29.9000000Z ##[error]Process completed with exit code 1.",
].join("\n");

const steps = [
  { number: 1, started_at: "2026-12-03T14:22:47Z", completed_at: "2026-12-03T14:22:47Z" },
  { number: 3, started_at: "2026-12-03T14:23:03Z", completed_at: "2026-12-03T14:23:08Z" },
  { number: 9, started_at: "2026-12-03T14:24:36Z", completed_at: "2026-12-03T14:34:29Z" },
];

test("gives each step the log lines from its own time window, without timestamps or color codes", () => {
  assert.deepEqual(stepLines(LOG, steps, 9), ["##[group]Run pnpm test", "FAIL src/a.test.ts", "##[error]Process completed with exit code 1."]);
  assert.deepEqual(stepLines(LOG, steps, 3), ["git fetch"]);
  assert.deepEqual(stepLines(LOG, steps, 42), []);
});

test("pages from the end so the phone only gets the last lines first", () => {
  const lines = Array.from({ length: 400 }, (_, i) => `line ${i}`);
  const last = pageTail(lines, null, 150);
  assert.deepEqual([last.start, last.lines.length, last.lines.at(-1)], [250, 150, "line 399"]);
  const earlier = pageTail(lines, last.start, 150);
  assert.deepEqual([earlier.start, earlier.lines[0], earlier.lines.at(-1)], [100, "line 100", "line 249"]);
  assert.deepEqual(pageTail(lines, 100, 150).start, 0);
});
