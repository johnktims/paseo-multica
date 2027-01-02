#!/usr/bin/env node
// Runs every `scripts/screenshot.mjs --only <set>` check at both sizes, each against fresh dev daemons
// set up the way that set needs (a second host, seed-paseo, a host without Multica plus seed-local, a
// snooze of 20 s, the plugin from before #141 for inbox-filters-old, three hosts for update), takes each set's real exit
// status, retries a failed set once on fresh daemons before calling it failed, waits for the machine
// to be quiet enough for timing checks, and prints a pass/fail table. Exit status 1 if any set failed.
//
//   node scripts/check-all.mjs [--sets motion,search] [--sizes desktop,phone] [--list] [--no-retry]
//                              [--max-load 8] [--wait-load 10] [--shots <dir>] [--timeout 900]
//
// Env: CHECK_ALL_HOME (daemon homes, default $TMPDIR/paseo-multica-check; each run starts clean),
// CHECK_ALL_PORT (first of three ports, default 6840), CHECK_ALL_OLD (a checkout of the commit before
// #141 with node_modules, for inbox-filters-old; made under CHECK_ALL_HOME when unset), CHECK_ALL_OLD_189
// (the same for the commit before #189, Old box in the update set).
// PNGs go to <CHECK_ALL_HOME>/shots, not docs/screenshots, so a run never dirties the tree (--shots to
// keep them elsewhere). It starts only daemons with their own home and port, never ~/.paseo or 6767,
// and stops each one when its run ends.
import { spawn, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { loadavg, tmpdir } from "node:os";
import { delimiter, dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";

const repo = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const { values } = parseArgs({
  options: {
    sets: { type: "string" },
    sizes: { type: "string", default: "desktop,phone" },
    list: { type: "boolean", default: false },
    "no-retry": { type: "boolean", default: false },
    "max-load": { type: "string", default: "8" },
    "wait-load": { type: "string", default: "10" },
    shots: { type: "string" },
    timeout: { type: "string", default: "900" },
  },
});

// Setup of each set: plain (one fake daemon), two (a second host "Build box" with the Operations
// fixtures, `--second-home`), two+paseo (the same, both seeded with seed-paseo), paseo (one daemon,
// seed-paseo), local (a host without Multica, seed-local), local-bare (the same, not seeded), local+snooze
// (the same with a 20 s snooze), seeded (a Multica host and seed-local), old (a second host running the
// plugin from before #141), scaled (one fake daemon with FAKE_MULTICA_SCALE=500), heavy (one with
// FAKE_MULTICA_HEAVY=1 and FAKE_MULTICA_SCALE=80), update (issue #189:
// this host installed from a Git repository one commit behind, `install-git` then `bump`; Build box
// with the Operations fixtures on a folder install, `--second-home`; Old box on the plugin from before
// #189, `--third-home`).
const SETS = {
  default: "plain",
  ticket: "plain", "reply-row": "plain", latest: "plain", links: "plain", rapid: "plain", outbox: "plain", steer: "plain", send: "plain",
  scroll: "plain", pr: "plain", "pr-actions": "plain", "pr-list": "plain", push: "plain", keys: "plain",
  connections: "plain", "local-help": "plain", theme: "plain", motion: "plain", chat: "plain", loading: "plain", back: "plain",
  enter: "plain", measure: "plain", "inbox-filters": "plain", "inbox-usability": "plain",
  "inbox-home": "plain", notices: "plain", rotate: "plain", uploads: "plain",
  "chat-everywhere": "paseo",
  board: "scaled",
  "run-log": "heavy",
  attachments: "two", hosts: "two", down: "two", search: "two", hop: "two", "slow-host": "two",
  paseo: "two+paseo", command: "two+paseo",
  local: "seeded",
  "local-write": "local", "local-inbox": "local", "local-waiting": "local", "local-chat": "local", "local-uploads": "local",
  "local-empty": "local-bare", "local-help-local": "local-bare", "local-check": "local+snooze",
  "inbox-filters-old": "old",
  update: "update",
  "needs-me": "two",
  "sidebar-search": "two",
  "inbox-density": "two",
  "sidebar-chat": "plain",
};
// Sets that only make sense at one size: `measure` reads a phone's pinned PR toolbar ("Show the file
// list" exists only there; a wide layout has the list beside the diff).
const ONLY_SIZE = { measure: ["phone"] };
const ports = (() => {
  const first = Number(process.env.CHECK_ALL_PORT ?? 6840);
  return [first, first + 1, first + 2];
})();
const base = process.env.CHECK_ALL_HOME ? resolve(process.env.CHECK_ALL_HOME) : join(process.env.TMPDIR || tmpdir(), "paseo-multica-check");
if (base === resolve(process.env.HOME ?? "/", ".paseo") || ports.includes(6767)) throw new Error("refusing to use the default Paseo home or port");
const shots = resolve(values.shots ?? join(base, "shots"));
const homeA = join(base, "a");
const homeB = join(base, "b");
const homeC = join(base, "c");
const sizes = values.sizes.split(",").map((size) => size.trim()).filter(Boolean);
const wanted = values.sets ? values.sets.split(",").map((set) => set.trim()) : Object.keys(SETS);
for (const set of wanted) if (!(set in SETS)) throw new Error(`unknown set ${set}; known: ${Object.keys(SETS).join(", ")}`);
if (values.list) {
  for (const set of wanted) console.log(`${set.padEnd(18)} ${SETS[set]}`);
  process.exit(0);
}

const sleep = (ms) => new Promise((done) => setTimeout(done, ms));
const log = (text) => process.stderr.write(`${text}\n`);

// A checkout of the commit before the inbox filters (#141) to run Build box's old plugin from, or of
// the commit before plugin updates (#189) for the update set's Old box.
const OLD_REFS = { 141: { ref: "a593fc8~1", env: "CHECK_ALL_OLD", dir: "old-plugin" }, 189: { ref: "dedd1c6", env: "CHECK_ALL_OLD_189", dir: "old-plugin-189" } };
function oldPluginDir(issue = 141) {
  const { ref, env: envName, dir: name } = OLD_REFS[issue];
  const dir = process.env[envName] ? resolve(process.env[envName]) : join(base, name);
  if (existsSync(join(dir, "scripts/dev-daemon.sh"))) return dir;
  // A checkout deleted with its home is still registered; forget it first.
  spawnSync("git", ["worktree", "prune"], { cwd: repo, encoding: "utf8" });
  const added = spawnSync("git", ["worktree", "add", "--detach", dir, ref], { cwd: repo, encoding: "utf8" });
  if (added.status !== 0) throw new Error(`could not check out the plugin from before #${issue}: ${added.stderr}`);
  try {
    symlinkSync(join(repo, "node_modules"), join(dir, "node_modules"));
  } catch {
    // a copy of its own: npm ci below
  }
  return dir;
}

function stopAll(daemons) {
  for (const [dir, home, port] of daemons) spawnSync(join(dir, "scripts/dev-daemon.sh"), ["stop"], { cwd: dir, env: { ...process.env, PASEO_DEV_HOME: home, PASEO_DEV_PORT: String(port) }, encoding: "utf8", timeout: 120_000 });
}

// Runs one attempt of one set at one size: fresh homes, the daemons it needs, the set, then stops them.
// A failed attempt's whole output goes to <home>/logs/<set>-<size>-<n>.log (issue #157: a note of
// "name: 'TimeoutError'" said nothing of where the set had stopped).
const logs = join(base, "logs");
const tries = new Map();
async function attempt(set, size) {
  const tryNumber = (tries.get(`${set}-${size}`) ?? 0) + 1;
  tries.set(`${set}-${size}`, tryNumber);
  const kind = SETS[set];
  rmSync(homeA, { recursive: true, force: true });
  rmSync(homeB, { recursive: true, force: true });
  rmSync(homeC, { recursive: true, force: true });
  mkdirSync(shots, { recursive: true });
  const started = [];
  const startAt = (dir, home, port, env = {}) => {
    const script = join(dir, "scripts/dev-daemon.sh");
    if (set === "attachments") env.FAKE_MULTICA_ATTACHMENTS = "1";
    if (set === "rotate") Object.assign(env, { FAKE_GH_REPLACED_CARDS: "1", FAKE_GH_WIDE_PR: "1" });
    // The dev-daemon.sh of an old checkout leaves HOME alone, and Paseo updates the skills it finds there.
    if (dir !== repo) {
      const user = join(home, "user");
      mkdirSync(user, { recursive: true });
      env = { ...env, HOME: user, PATH: `${dirname(process.execPath)}${delimiter}${process.env.PATH}` };
    }
    const result = spawnSync(script, ["start"], { cwd: dir, env: { ...process.env, PASEO_DEV_HOME: home, PASEO_DEV_PORT: String(port), ...env }, encoding: "utf8", timeout: 300_000 });
    started.push([dir, home, port]);
    if (result.status !== 0) throw new Error(`dev-daemon start failed: ${(result.stderr || result.stdout || "").trim().split("\n").slice(-2).join(" ")}`);
  };
  const seed = (dir, home, port, what) => {
    const result = spawnSync(join(dir, "scripts/dev-daemon.sh"), [what], { cwd: dir, env: { ...process.env, PASEO_DEV_HOME: home, PASEO_DEV_PORT: String(port) }, encoding: "utf8", timeout: 300_000 });
    if (result.status !== 0) throw new Error(`${what} failed: ${(result.stderr || result.stdout || "").trim().split("\n").slice(-2).join(" ")}`);
  };
  const env = { ...process.env, PASEO_DEV_HOME: homeA };
  // `default` is the run with no --only (the board, create, ticket and inbox walk-through).
  const args = ["scripts/screenshot.mjs", ...(set === "default" ? [] : ["--only", set]), "--size", size, "--out", shots];
  try {
    const noMultica = kind === "local" || kind === "local-bare" || kind === "local+snooze";
    const snooze = kind === "local+snooze" ? { PASEO_DEV_SNOOZE_SECONDS: "20" } : {};
    if (kind === "update") {
      const old = oldPluginDir(189);
      if (!existsSync(join(old, "node_modules"))) spawnSync("npm", ["ci"], { cwd: old, encoding: "utf8" });
      startAt(repo, homeA, ports[0]);
      seed(repo, homeA, ports[0], "install-git");
      seed(repo, homeA, ports[0], "bump");
      startAt(repo, homeB, ports[1], { FAKE_MULTICA_FIXTURES: "ops" });
      startAt(old, homeC, ports[2], { FAKE_MULTICA_FIXTURES: "ops" });
      args.push("--second-home", homeB, "--third-home", homeC);
    } else if (kind === "old") {
      const old = oldPluginDir();
      if (!existsSync(join(old, "node_modules"))) spawnSync("npm", ["ci"], { cwd: old, encoding: "utf8" });
      startAt(old, homeB, ports[1], { FAKE_MULTICA_FIXTURES: "ops" });
      startAt(repo, homeA, ports[0]);
    } else {
      startAt(repo, homeA, ports[0], { ...(noMultica ? { PASEO_DEV_NO_MULTICA: "1" } : {}), ...snooze, ...(kind === "scaled" ? { FAKE_MULTICA_SCALE: "500" } : {}), ...(kind === "heavy" ? { FAKE_MULTICA_HEAVY: "1", FAKE_MULTICA_SCALE: "80" } : {}) });
      if (kind === "two" || kind === "two+paseo") startAt(repo, homeB, ports[1], { FAKE_MULTICA_FIXTURES: "ops" });
    }
    if (kind === "paseo" || kind === "two+paseo") {
      seed(repo, homeA, ports[0], "seed-paseo");
      if (kind === "two+paseo") seed(repo, homeB, ports[1], "seed-paseo");
    }
    if (kind === "local" || kind === "local+snooze" || kind === "seeded") {
      seed(repo, homeA, ports[0], "seed-local");
    }
    if (SETS[set].startsWith("two") || kind === "old") args.push("--second-home", homeB);
    if (kind === "local+snooze") env.PASEO_DEV_SNOOZE_SECONDS = "20";
    const run = spawnSync("node", args, { cwd: repo, env, encoding: "utf8", timeout: Number(values.timeout) * 1000, maxBuffer: 64 * 1024 * 1024 });
    const output = `${run.stdout ?? ""}${run.stderr ?? ""}`;
    if (run.status === 0) return { ok: true, note: "" };
    mkdirSync(logs, { recursive: true });
    const saved = join(logs, `${set}-${size}-${tryNumber}.log`);
    writeFileSync(saved, output);
    const lines = output.split("\n").map((line) => line.trim()).filter(Boolean);
    // Playwright's "locator.waitFor: Timeout 10000ms exceeded." and what it was waiting for, or the
    // script's own Error message, rather than the trailing "name: 'TimeoutError'".
    const last = (test) => [...lines].reverse().find(test);
    const thrown = last((line) => /^[\w.]+: Timeout \d+ms exceeded/.test(line)) ?? last((line) => /^(\w*Error\b|Error\b)/.test(line)) ?? last((line) => !/^(at |Node\.js|\^|\{|\}|name:|-)/.test(line)) ?? "";
    const waiting = last((line) => /^- waiting for /.test(line));
    const error = waiting && /Timeout/.test(thrown) ? `${thrown} ${waiting.replace(/^- /, "")}` : thrown;
    const why = run.error?.code === "ETIMEDOUT" ? `timed out after ${values.timeout} s` : error;
    return { ok: false, note: `${why.slice(0, 240)} (${saved})` };
  } catch (error) {
    return { ok: false, note: String(error.message ?? error).slice(0, 200) };
  } finally {
    stopAll(started);
    await sleep(500);
  }
}

// The machine's 1-minute load: timing checks (motion, outbox, links) are unreliable on a busy one.
async function quiet() {
  const max = Number(values["max-load"]);
  const deadline = Date.now() + Number(values["wait-load"]) * 60_000;
  while (loadavg()[0] > max && Date.now() < deadline) {
    log(`load ${loadavg()[0].toFixed(1)} is over ${max}; waiting`);
    await sleep(15_000);
  }
  return loadavg()[0];
}

const rows = [];
for (const set of wanted) {
  for (const size of sizes.filter((size) => !ONLY_SIZE[set] || ONLY_SIZE[set].includes(size))) {
    const load = await quiet();
    if (load > Number(values["max-load"])) log(`warning: load ${load.toFixed(1)} is still over ${values["max-load"]}; timing checks may fail for that`);
    const t0 = Date.now();
    log(`${set} ${size} ...`);
    let result = await attempt(set, size);
    let status = result.ok ? "pass" : "FAIL";
    let note = result.note;
    if (!result.ok && !values["no-retry"]) {
      log(`${set} ${size} failed (${result.note}); retrying once on fresh daemons`);
      const again = await attempt(set, size);
      if (again.ok) {
        status = "flaky";
        note = `passed on retry; first: ${result.note}`;
      } else note = again.note;
    }
    rows.push({ set, size, status, seconds: Math.round((Date.now() - t0) / 1000), load: load.toFixed(1), note });
    log(`${set} ${size}: ${status}`);
  }
}

const pad = (text, width) => String(text).padEnd(width);
console.log(`\n${pad("set", 18)}${pad("size", 9)}${pad("result", 8)}${pad("secs", 6)}${pad("load", 6)}note`);
for (const row of rows) console.log(`${pad(row.set, 18)}${pad(row.size, 9)}${pad(row.status, 8)}${pad(row.seconds, 6)}${pad(row.load, 6)}${row.note}`);
const failed = rows.filter((row) => row.status === "FAIL");
const flaky = rows.filter((row) => row.status === "flaky");
console.log(`\n${rows.length - failed.length - flaky.length} passed, ${flaky.length} passed only on retry, ${failed.length} failed`);
writeFileSync(join(base, "last-run.json"), JSON.stringify(rows, null, 2));
process.exit(failed.length ? 1 : 0);
