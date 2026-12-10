import assert from "node:assert/strict";
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";

test("perf spans count the processes and requests made inside them, and only those", async () => {
  const file = join(mkdtempSync(join(tmpdir(), "multica-perf-")), "perf.jsonl");
  process.env.PASEO_MULTICA_PERF = file;
  const perf = await import(`./perf.ts?${Date.now()}`);
  const value = await perf.perfSpan("rpc multica.issues", async () => {
    perf.noteSpawn(["issue", "list", "--limit", "100"], 30, 1000);
    perf.noteSpawn(["agent", "list"], 20, 200);
    perf.noteHttp("GET", "/api/issues/0a000000-0000-4000-8000-000000000001/comments?fold=true", 5, 50);
    return { cards: [1, 2, 3] };
  }, perf.jsonBytes);
  assert.deepEqual(value, { cards: [1, 2, 3] });
  await perf.perfSpan("watcher tick", async () => perf.noteGh(["api", "graphql", "-f", "query=..."], 10, 10));
  const lines = readFileSync(file, "utf8").trim().split("\n").map((line) => JSON.parse(line));
  assert.equal(lines.length, 2);
  assert.equal(lines[0].span, "rpc multica.issues");
  assert.equal(lines[0].spawns, 2);
  assert.equal(lines[0].http, 1);
  assert.equal(lines[0].inBytes, 1250);
  assert.equal(lines[0].outBytes, JSON.stringify({ cards: [1, 2, 3] }).length);
  assert.deepEqual(lines[0].calls, { "multica issue list": 1, "multica agent list": 1, "GET /api/issues/:id/comments": 1 });
  assert.equal(lines[1].gh, 1);
  assert.equal(lines[1].spawns, 0);
  delete process.env.PASEO_MULTICA_PERF;
});

test("the fake grows to the asked number of tickets, the same each time", async () => {
  type Seeded = { issues: { id: string; title: string }[]; runs: { status: string }[] };
  const { seed } = (await import(join(import.meta.dirname, "..", "scripts", "fake-multica", "fixtures.mjs"))) as { seed(now?: number): Seeded };
  process.env.FAKE_MULTICA_SCALE = "300";
  try {
    const a = seed(Date.UTC(2026, 0, 1));
    const b = seed(Date.UTC(2026, 0, 1));
    assert.equal(a.issues.length, 300);
    assert.equal(new Set(a.issues.map((issue) => issue.id)).size, 300);
    assert.deepEqual(a.issues.map((issue) => issue.title), b.issues.map((issue) => issue.title));
    assert.ok(a.runs.some((run) => run.status === "running"));
  } finally {
    delete process.env.FAKE_MULTICA_SCALE;
  }
});
