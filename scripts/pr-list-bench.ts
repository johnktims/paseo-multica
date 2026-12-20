// Times the Pull requests list's server build against the fake multica and fake gh at scale
// (SWE-1465): a cold build in a fresh process (and, when it answers before the per-ticket scan
// ends, the scan's end), then warm ones, with the per-ticket HTTP reads and gh calls each made,
// counted from the fakes' logs. Invented fixtures only; nothing real.
//
//   node --experimental-strip-types scripts/pr-list-bench.ts [--scale 2000] [--warm 3] [--read-delay-ms 0]
//
// --read-delay-ms slows every fake Multica read (comment-control.json's readDelayMs) to stand in
// for a remote server's round trip. --control '<json>' writes comment-control.json as given (for
// example '{"failCommentRoute":true,"failDelayMs":40,"linkedDelayMs":300}'); the most ticket reads
// in flight at once and the `prs` events sent are printed after each build.
import { spawn } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { parseArgs } from "node:util";

const { values } = parseArgs({ options: { scale: { type: "string", default: "2000" }, warm: { type: "string", default: "3" }, "read-delay-ms": { type: "string", default: "0" }, control: { type: "string" } } });
const root = resolve(import.meta.dirname, "..");
const fake = join(root, "scripts/fake-multica");
const dir = mkdtempSync(join(tmpdir(), "pr-list-bench-"));
const config = join(dir, "config.json");
Object.assign(process.env, {
  FAKE_MULTICA_SCALE: values.scale,
  FAKE_MULTICA_STATE: join(dir, "state.json"),
  FAKE_MULTICA_LOG: join(dir, "calls.log"),
  PASEO_MULTICA_BIN: join(fake, "multica"),
  PASEO_MULTICA_CONFIG: config,
  PASEO_GH_BIN: join(root, "scripts/fake-gh/gh"),
  FAKE_GH_STATE: join(dir, "gh-state.json"),
  FAKE_GH_LOG: join(dir, "gh-calls.log"),
  FAKE_MULTICA_WORKDIRS: join(dir, "runs"),
  PASEO_MULTICA_DATA: join(dir, "local-data"),
  PASEO_MULTICA_STREAM: "0",
});
const server = spawn(process.execPath, [join(fake, "api-server.mjs"), "--config", config], { stdio: "ignore", env: process.env });
try {
  for (let i = 0; i < 400 && !existsSync(config); i++) await new Promise((done) => setTimeout(done, 50));
  const control = { ...(values.control ? (JSON.parse(values.control) as object) : {}), ...(Number(values["read-delay-ms"]) > 0 ? { readDelayMs: Number(values["read-delay-ms"]) } : {}) };
  if (Object.keys(control).length > 0) writeFileSync(join(dir, "comment-control.json"), JSON.stringify(control));
  const { issueRows } = await import("../server/issue-store.ts");
  const list = await import("../server/pr-list.ts");
  const { connectionKey } = await import("../server/connection.ts");
  const { listen } = await import("../server/watch/hub.ts");
  let told = 0;
  listen(connectionKey(), (event) => void (told += event.topics.filter((topic) => topic === "prs").length));
  const peakFile = join(dir, "read-peak.json");
  const peak = () => (existsSync(peakFile) ? (JSON.parse(readFileSync(peakFile, "utf8")) as { peak: number }).peak : 0);
  const tickets = await issueRows();
  const open = tickets.filter((t) => ["in_progress", "in_review", "blocked", "todo"].includes(String(t.status_category))).length;
  console.log(`scale ${values.scale}: ${tickets.length} tickets, ${open} in todo/in progress/in review/blocked, read delay ${values["read-delay-ms"]} ms`);
  const httpCalls = () => readFileSync(join(dir, "calls.log"), "utf8").split("\n").filter((line) => / api GET \/api\/issues\/[^/]+\/(comments|pull-requests)/.test(line)).length;
  const ghCalls = () => (existsSync(join(dir, "gh-calls.log")) ? readFileSync(join(dir, "gh-calls.log"), "utf8").trim().split("\n").filter(Boolean).length : 0);
  const keys = (rows: { identifier: string; repo: string; number: number }[]) => rows.map((row) => `${row.identifier} ${row.repo}#${row.number}`).sort();
  const run = async (label: string) => {
    rmSync(peakFile, { force: true });
    const [http, gh, started] = [httpCalls(), ghCalls(), performance.now()];
    const result = await list.getPrList({});
    const ms = Math.round(performance.now() - started);
    const scan = list.scanRunning?.() ?? null;
    console.log(`${label.padEnd(16)} ${String(ms).padStart(6)} ms  ticket reads ${String(httpCalls() - http).padStart(5)}  gh ${ghCalls() - gh}  rows ${String(result.rows.length).padStart(3)}  errors ${result.errors.length}${scan ? "  (scan still running)" : ""}`);
    if (scan) {
      const reads = httpCalls();
      await scan;
      console.log(`${"  scan ends".padEnd(16)} ${String(Math.round(performance.now() - started)).padStart(6)} ms  ticket reads ${String(httpCalls() - reads).padStart(5)} more in the background`);
    }
    console.log(`${"".padEnd(16)} peak ticket reads in flight ${peak()}, prs sent so far ${told}`);
    return keys(result.rows);
  };
  // Each build after the first is what a client asks when told `prs`, or after the cache's minute.
  await run("cold answer");
  const full = await run("after the scan");
  for (let i = 1; i <= Number(values.warm); i++) {
    list.forgetPrList();
    const warm = await run(`warm ${i}`);
    if (warm.join() !== full.join()) throw new Error("warm rows differ from the full list");
  }
  console.log(`full list: ${full.length} rows`);
} finally {
  server.kill();
  rmSync(dir, { recursive: true, force: true });
}
