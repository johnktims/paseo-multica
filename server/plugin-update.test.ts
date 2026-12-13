// Issue #189: the plugin's updater on one host (server/plugin-update.ts) against a stubbed paseo CLI:
// which daemon it may touch, the cached check, one update at a time, reading the outcome back after
// the reload, and the detached runner outliving the process that started it.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { clientFingerprint, createUpdater, NO_HOME, OTHER_DAEMON, paseoCli, RUNNER, runOutcome, type Exec, type UpdateDeps } from "./plugin-update.ts";

const SHA_A = "1a2b3c4d5e6f708192a3b4c5d6e7f8091a2b3c4d";
const SHA_B = "9f8e7d6c5b4a39281706f5e4d3c2b1a09f8e7d6c";

function home(serverId = "srv_test") {
  const dir = mkdtempSync(join(tmpdir(), "multica-update-test-"));
  writeFileSync(join(dir, "server-id"), `${serverId}\n`);
  const plugin = join(dir, "plugins", "multica", "checkout");
  mkdirSync(join(plugin, "client"), { recursive: true });
  mkdirSync(join(plugin, "shared"), { recursive: true });
  writeFileSync(join(plugin, "index.client.tsx"), "export default function () {}\n");
  writeFileSync(join(plugin, "client", "view.tsx"), "export const view = 1;\n");
  writeFileSync(join(plugin, "client", "view.test.ts"), "// not part of the bundle\n");
  return { dir, plugin };
}

interface Stub {
  calls: string[][];
  exec: Exec;
}

function cli({ path, kind = "git", check = "update", fail = {} as Record<string, string> }: { path: string; kind?: string; check?: string; fail?: Record<string, string> }): Stub {
  const calls: string[][] = [];
  return {
    calls,
    async exec(command, args) {
      calls.push([command, ...args]);
      if (command === "git") return { stdout: `${SHA_A} 2026-03-10T09:00:00+00:00\n`, stderr: "" };
      const joined = args.join(" ");
      for (const [match, message] of Object.entries(fail)) if (joined.includes(match)) throw new Error(message);
      if (joined.includes("plugin ls multica")) return { stdout: JSON.stringify([{ id: "multica", path, installation: { identity: { kind }, currentRevision: kind === "npm" ? "1.4.0" : SHA_A } }]), stderr: "" };
      if (joined.includes("--check")) return { stdout: JSON.stringify([{ id: "multica", outcome: check, current: {}, target: { kind: "git", commit: SHA_B }, links: [] }]), stderr: "" };
      throw new Error(`unexpected ${joined}`);
    },
  };
}

function deps(env: NodeJS.ProcessEnv, stub: Stub, extra: Partial<UpdateDeps> = {}): UpdateDeps & { started: string[][]; clock: { now: number } } {
  const started: string[][] = [];
  const clock = { now: Date.parse("2026-03-12T15:00:00Z") };
  return {
    env,
    exec: stub.exec,
    startRunner: (command, args) => {
      started.push([command, ...args]);
      return 4242;
    },
    now: () => clock.now,
    serverId: async () => "srv_test",
    argv1: undefined,
    execPath: "/usr/bin/node",
    alive: () => true,
    started,
    clock,
    ...extra,
  };
}

const envFor = (dir: string) => ({ PASEO_HOME: dir, PASEO_CLI: "", PASEO_MULTICA_DATA: join(dir, "plugin-data", "multica"), PASEO_HOST: "elsewhere:1234", PATH: process.env.PATH });

test("every call goes to this daemon's home, without PASEO_HOST, with fixed arguments", async () => {
  const { dir, plugin } = home();
  const stub = cli({ path: plugin });
  const execs: NodeJS.ProcessEnv[] = [];
  const updater = createUpdater(deps(envFor(dir), { ...stub, exec: (command, args, options) => (execs.push(options.env), stub.exec(command, args, options)) }));
  const answer = await updater.version({ check: true });
  assert.equal(answer.updatable, true);
  for (const call of stub.calls.filter((call) => call[0] !== "git")) assert.deepEqual(call.slice(1, 3), ["--home", dir]);
  assert.ok(execs.every((env) => env.PASEO_HOST === undefined));
  assert.deepEqual(stub.calls.find((call) => call.includes("--check"))?.slice(3), ["plugin", "update", "multica", "--check", "--json"]);
  rmSync(dir, { recursive: true, force: true });
});

test("no PASEO_HOME, or a home that belongs to another daemon: not updatable, nothing run", async () => {
  const { dir, plugin } = home("srv_other");
  const stub = cli({ path: plugin });
  const none = await createUpdater(deps({ PATH: process.env.PATH }, stub)).version({ check: true });
  assert.deepEqual([none.updatable, none.reason], [false, NO_HOME]);
  const other = createUpdater(deps(envFor(dir), stub));
  const answer = await other.version({ check: true });
  assert.deepEqual([answer.updatable, answer.reason], [false, OTHER_DAEMON]);
  await assert.rejects(other.apply(), new RegExp(OTHER_DAEMON));
  assert.equal(stub.calls.length, 0, "the CLI never ran");
  rmSync(dir, { recursive: true, force: true });
});

test("the installed version: short commit and its date, and a fingerprint of the client code only", async () => {
  const { dir, plugin } = home();
  const updater = createUpdater(deps(envFor(dir), cli({ path: plugin })));
  const answer = await updater.version({});
  assert.deepEqual(answer.installed, { source: "git", revision: "1a2b3c4", date: "2026-03-10T09:00:00+00:00", dateKind: "commit" });
  assert.equal(answer.check, null, "no check unless asked");
  const before = clientFingerprint(plugin);
  assert.equal(answer.clientCode, before);
  writeFileSync(join(plugin, "client", "view.test.ts"), "// a test changed\n");
  assert.equal(clientFingerprint(plugin), before, "tests aren't client code");
  writeFileSync(join(plugin, "client", "view.tsx"), "export const view = 2;\n");
  assert.notEqual(clientFingerprint(plugin), before);
  rmSync(dir, { recursive: true, force: true });
});

test("the check is cached, asked afresh by Check again after a moment, and reports the newer commit", async () => {
  const { dir, plugin } = home();
  const stub = cli({ path: plugin });
  const d = deps(envFor(dir), stub);
  const updater = createUpdater(d);
  const first = await updater.version({ check: true });
  assert.deepEqual([first.check?.outcome, first.check?.target], ["update", "9f8e7d6"]);
  await updater.version({ check: true });
  const checks = () => stub.calls.filter((call) => call.includes("--check")).length;
  assert.equal(checks(), 1);
  await updater.version({ check: true, fresh: true });
  assert.equal(checks(), 1, "Check again right after a check uses it");
  d.clock.now += 20_000;
  await updater.version({ check: true, fresh: true });
  assert.equal(checks(), 2);
  d.clock.now += 11 * 60_000;
  await updater.version({ check: true });
  assert.equal(checks(), 3, "older than ten minutes");
  rmSync(dir, { recursive: true, force: true });
});

test("a folder install: nothing to pull, update it there", async () => {
  const { dir, plugin } = home();
  const stub = cli({ path: plugin, kind: "directory" });
  const updater = createUpdater(deps(envFor(dir), stub));
  const answer = await updater.version({ check: true });
  assert.equal(answer.updatable, false);
  assert.equal(answer.reason, "Installed from a folder on this host; update it there");
  assert.equal(answer.installed?.source, "directory");
  await assert.rejects(updater.apply(), /folder/);
  assert.equal(stub.calls.filter((call) => call.includes("--check")).length, 0);
  rmSync(dir, { recursive: true, force: true });
});

test("an npm install: its version, and when it was installed", async () => {
  const { dir, plugin } = home();
  const answer = await createUpdater(deps(envFor(dir), cli({ path: plugin, kind: "npm" }))).version({});
  assert.equal(answer.installed?.revision, "1.4.0");
  assert.equal(answer.installed?.dateKind, "installed");
  rmSync(dir, { recursive: true, force: true });
});

test("apply: records the start, starts one detached runner, and a second tap joins it", async () => {
  const { dir, plugin } = home();
  const d = deps(envFor(dir), cli({ path: plugin }));
  const updater = createUpdater(d);
  const [one, two] = await Promise.all([updater.apply(), updater.apply()]);
  assert.equal(one.update?.state, "running");
  assert.equal(two.update?.state, "running");
  await updater.apply();
  assert.equal(d.started.length, 1, "one runner");
  const [command, flag, code, paseo, homeArg, file, timeout] = d.started[0]!;
  assert.deepEqual([command, flag, code, homeArg, file, timeout], ["/usr/bin/node", "-e", RUNNER, dir, updater.statePath, "600000"]);
  assert.ok(paseo);
  const record = JSON.parse(readFileSync(updater.statePath, "utf8"));
  assert.equal(record.from, "1a2b3c4");
  rmSync(dir, { recursive: true, force: true });
});

test("after the reload the new instance reads the outcome back; it stays 'recent' for a while", async () => {
  const { dir, plugin } = home();
  const d = deps(envFor(dir), cli({ path: plugin }));
  await createUpdater(d).apply();
  // The runner's write (what `paseo plugin update multica --yes --json` printed), then a new process.
  const path = join(dir, "plugin-data", "multica", "update.json");
  const record = JSON.parse(readFileSync(path, "utf8"));
  writeFileSync(path, JSON.stringify({ ...record, pid: 4242, finishedAt: new Date(d.clock.now + 9000).toISOString(), exitCode: 0, stdout: JSON.stringify([{ id: "multica", outcome: "updated", plugin: { id: "multica", installation: { identity: { kind: "git" }, currentRevision: SHA_B } } }]) }));
  d.clock.now += 10_000;
  const after = await createUpdater(d).version({});
  assert.deepEqual(after.update && { state: after.update.state, from: after.update.from, to: after.update.to, recent: after.update.recent }, { state: "updated", from: "1a2b3c4", to: "9f8e7d6", recent: true });
  d.clock.now += 16 * 60_000;
  assert.equal((await createUpdater(d).version({})).update?.recent, false);
  rmSync(dir, { recursive: true, force: true });
});

test("a runner that died, or never wrote: the run is called failed, not running forever", async () => {
  const { dir, plugin } = home();
  let alive = true;
  const d = deps(envFor(dir), cli({ path: plugin }), { alive: () => alive });
  const updater = createUpdater(d);
  await updater.apply();
  const path = join(dir, "plugin-data", "multica", "update.json");
  writeFileSync(path, JSON.stringify({ ...JSON.parse(readFileSync(path, "utf8")), pid: 4242 }));
  assert.equal((await updater.version({})).update?.state, "running");
  alive = false;
  const gone = (await updater.version({})).update;
  assert.deepEqual([gone?.state, gone?.error], ["failed", "The updater stopped without a result"]);
  rmSync(dir, { recursive: true, force: true });
});

test("the updater's answers: updated, an error, a folder, nothing to do, and garbage with a non-zero exit", () => {
  const out = (entry: object) => JSON.stringify([entry]);
  assert.deepEqual(runOutcome({ startedAt: "x", from: null, finishedAt: "y", exitCode: 0, stdout: out({ id: "multica", outcome: "updated", plugin: { commit: SHA_B } }) }), { state: "updated", to: "9f8e7d6", error: null });
  assert.deepEqual(runOutcome({ startedAt: "x", from: null, finishedAt: "y", exitCode: 1, stdout: out({ id: "multica", outcome: "error", error: 'Plugin "multica" requires Paseo >=99.0.0.' }) }), { state: "failed", to: null, error: 'Plugin "multica" requires Paseo >=99.0.0.' });
  assert.equal(runOutcome({ startedAt: "x", from: null, finishedAt: "y", exitCode: 0, stdout: out({ id: "multica", outcome: "local" }) }).error, "Installed from a folder on this host; update it there");
  assert.equal(runOutcome({ startedAt: "x", from: null, finishedAt: "y", exitCode: 0, stdout: out({ id: "multica", outcome: "current" }) }).state, "current");
  assert.deepEqual(runOutcome({ startedAt: "x", from: null, finishedAt: "y", exitCode: 1, stdout: "", stderr: "Error: Confirmation required; rerun with --yes.\n" }), { state: "failed", to: null, error: "Confirmation required; rerun with --yes." });
  assert.equal(runOutcome({ startedAt: "x", from: null, finishedAt: "y", exitCode: 3, stdout: "" }).error, "The updater exited with code 3");
});

test("the CLI: PASEO_CLI first, then the app's bundled one, then node_modules/.bin above the daemon, then PATH", () => {
  const dir = mkdtempSync(join(tmpdir(), "multica-cli-test-"));
  const app = join(dir, "Paseo", "resources");
  mkdirSync(join(app, "bin"), { recursive: true });
  writeFileSync(join(app, "bin", "paseo"), "");
  const worker = join(app, "app.asar", "node_modules", "@getpaseo", "server", "dist", "plugin-process.js");
  assert.equal(paseoCli({}, worker), join(app, "bin", "paseo"));
  assert.equal(paseoCli({ PASEO_CLI: join(app, "bin", "paseo") }, undefined), join(app, "bin", "paseo"));
  assert.equal(paseoCli({ PASEO_CLI: "relative/paseo" }, undefined), "paseo", "only an absolute path that exists");
  const npm = join(dir, "global", "lib");
  mkdirSync(join(npm, "node_modules", ".bin"), { recursive: true });
  writeFileSync(join(npm, "node_modules", ".bin", "paseo"), "");
  assert.equal(paseoCli({}, join(npm, "node_modules", "@getpaseo", "server", "dist", "plugin-process.js")), join(npm, "node_modules", ".bin", "paseo"));
  rmSync(dir, { recursive: true, force: true });
});

// The real runner, started detached by a stand-in plugin process that Paseo then kills (as a reload
// does): the runner keeps going and writes what the (stub) updater printed.
test("the detached runner outlives the plugin process that started it", async () => {
  const dir = mkdtempSync(join(tmpdir(), "multica-runner-test-"));
  const fake = join(dir, "paseo");
  writeFileSync(fake, `#!/usr/bin/env node\nsetTimeout(() => { process.stdout.write(JSON.stringify([{ id: "multica", outcome: "updated", plugin: { commit: "${SHA_B}" }, args: process.argv.slice(2) }])); }, 1500);\n`);
  chmodSync(fake, 0o755);
  const file = join(dir, "update.json");
  writeFileSync(file, JSON.stringify({ startedAt: new Date().toISOString(), from: "1a2b3c4" }));
  const plugin = spawn(process.execPath, ["--experimental-strip-types", "--no-warnings", "-e", `import("${join(import.meta.dirname, "plugin-update.ts")}").then(({ startDetached, RUNNER }) => { startDetached(process.execPath, ["-e", RUNNER, ${JSON.stringify(fake)}, ${JSON.stringify(dir)}, ${JSON.stringify(file)}, "60000"], process.env); setInterval(() => {}, 1000); })`], { stdio: "ignore" });
  // Wait for the runner to have started (it writes its pid first), then kill the plugin process.
  for (let i = 0; i < 100 && !JSON.parse(readFileSync(file, "utf8")).pid; i++) await new Promise((done) => setTimeout(done, 50));
  const runnerPid = JSON.parse(readFileSync(file, "utf8")).pid;
  assert.ok(runnerPid, "the runner started and noted its pid");
  plugin.kill();
  await new Promise((done) => plugin.once("exit", done));
  for (let i = 0; i < 100 && !JSON.parse(readFileSync(file, "utf8")).finishedAt; i++) await new Promise((done) => setTimeout(done, 50));
  const record = JSON.parse(readFileSync(file, "utf8"));
  assert.ok(record.finishedAt, "the runner finished after the plugin process was gone");
  assert.equal(record.exitCode, 0);
  assert.deepEqual(runOutcome(record), { state: "updated", to: "9f8e7d6", error: null });
  assert.deepEqual(JSON.parse(record.stdout)[0].args, ["--home", dir, "plugin", "update", "multica", "--yes", "--json"]);
  assert.equal(record.from, "1a2b3c4", "the plugin's own fields are kept");
  assert.ok(!existsSync(`${file}.tmp`));
  rmSync(dir, { recursive: true, force: true });
});
