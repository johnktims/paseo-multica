// Updating this host's copy of the plugin (issue #189), with Paseo's own updater.
//
// Which Paseo: the daemon this plugin process runs under, and no other.
//   - Its home is PASEO_HOME, which Paseo sets for its plugin processes. Without it the plugin can't
//     tell which daemon it belongs to, so it can't be updated from here (never a guess at ~/.paseo).
//   - The CLI is the one Paseo names in PASEO_CLI, else the one beside the daemon's own code (the
//     app's resources/bin/paseo, or node_modules/.bin/paseo above it), else `paseo` on PATH. It always
//     runs with `--home <that home>`, without PASEO_HOST/PASEO_PASSWORD, and fixed arguments only.
//   - Before anything runs, the home's server id must be the id of the daemon this process belongs to
//     (`paseo.hosts.list().self`), so a CLI reaching another daemon updates nothing.
//
// Surviving the update: applying it reloads the plugin, which ends this process (the daemon kills it
// and starts the new code). So the updater runs in a small detached runner (its own process group)
// that waits for `paseo plugin update multica --yes --json` and writes what it said into
// <plugin data>/update.json. The new plugin instance reads that file back (pluginVersionRpc), and the
// client polls it. The daemon applies the update itself once asked, so even a runner that died would
// leave the update done; the file then says the runner stopped without a result.
//
// The check (`--check --json`) may reach the network (a Git fetch, an npm registry), so it runs only
// when asked for (the settings, the notices), is cached for CHECK_TTL_MS and shared while in flight.
import { execCommand } from "@getpaseo/plugin/server";
import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, readdirSync, readFileSync, renameSync, statSync, writeFileSync, mkdirSync } from "node:fs";
import { dirname, isAbsolute, join, relative } from "node:path";
import { CHECK_TTL_MS, FRESH_MIN_MS, RECENT_MS, type CheckOutcome, type InstallSource, type PluginVersion } from "../shared/plugin-update.ts";
import { dataDir } from "./local-store.ts";

export const PLUGIN_ID = "multica";
const UPDATE_TIMEOUT_MS = 10 * 60_000;
// A runner that says "running" for longer than this has gone without writing its result.
const STALE_RUN_MS = UPDATE_TIMEOUT_MS + 60_000;

export const NO_HOME = "This host's Paseo didn't tell the plugin which daemon it runs under (no PASEO_HOME)";
export const OTHER_DAEMON = "The paseo CLI here reaches another daemon than the one running this plugin";
export const NO_SERVER_ID = "This host's Paseo didn't say which daemon the plugin runs under";

export type Exec = (command: string, args: string[], options: { env: NodeJS.ProcessEnv; timeout: number }) => Promise<{ stdout: string; stderr: string }>;
// Starts the detached runner; returns its pid.
export type StartRunner = (command: string, args: string[], env: NodeJS.ProcessEnv) => number | undefined;

export interface UpdateDeps {
  env: NodeJS.ProcessEnv;
  exec: Exec;
  startRunner: StartRunner;
  now(): number;
  // The server id of the daemon this plugin runs under.
  serverId(): Promise<string | null>;
  // The script the plugin process was started from (the daemon's plugin worker).
  argv1: string | undefined;
  // Node for the runner: the plugin process's own executable (Electron's, as node, in the app).
  execPath: string;
  alive(pid: number): boolean;
}

// The record in update.json. The runner adds what the updater said.
interface RunRecord {
  startedAt: string;
  from: string | null;
  pid?: number;
  finishedAt?: string;
  exitCode?: number | null;
  stdout?: string;
  stderr?: string;
}

interface Listed {
  id?: string;
  path?: string;
  installation?: { identity?: { kind?: string }; currentRevision?: string };
  npm?: { version?: string };
  commit?: string;
}

const execDefault: Exec = (command, args, options) => execCommand(command, args, options);

export const startDetached: StartRunner = (command, args, env) => {
  const child = spawn(command, args, { env, detached: true, stdio: "ignore", windowsHide: true });
  child.on("error", () => {});
  child.unref();
  return child.pid;
};

function aliveDefault(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === "EPERM";
  }
}

export function defaultDeps(serverId: () => Promise<string | null>): UpdateDeps {
  return { env: process.env, exec: execDefault, startRunner: startDetached, now: Date.now, serverId, argv1: process.argv[1], execPath: process.execPath, alive: aliveDefault };
}

export function daemonHome(env: NodeJS.ProcessEnv): string | null {
  const home = env.PASEO_HOME;
  return home && isAbsolute(home) && existsSync(home) ? home : null;
}

// The paseo CLI of the daemon this process runs under.
export function paseoCli(env: NodeJS.ProcessEnv, argv1: string | undefined): string {
  const named = env.PASEO_CLI?.trim();
  if (named && isAbsolute(named) && existsSync(named)) return named;
  if (argv1 && isAbsolute(argv1)) {
    // The desktop app: .../resources/app.asar/node_modules/@getpaseo/server/... runs beside .../resources/bin/paseo.
    const asar = /^(.*)[\\/]app\.asar(?:\.unpacked)?[\\/]/.exec(argv1);
    if (asar) {
      const bundled = join(asar[1]!, "bin", "paseo");
      if (existsSync(bundled)) return bundled;
    }
    // An npm install: the daemon's package sits in a node_modules with the CLI's shim in .bin.
    for (let dir = dirname(argv1); dirname(dir) !== dir; dir = dirname(dir)) {
      const shim = join(dir, "node_modules", ".bin", "paseo");
      if (existsSync(shim)) return shim;
    }
  }
  return "paseo";
}

function cliEnv(env: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
  const clean = { ...env };
  delete clean.PASEO_HOST;
  delete clean.PASEO_PASSWORD;
  return clean;
}

// The server id a home belongs to: its server-id file, else the one its pid file names.
export function homeServerId(home: string): string | null {
  try {
    const id = readFileSync(join(home, "server-id"), "utf8").trim();
    if (id) return id;
  } catch {
    // older homes: the pid file
  }
  try {
    const pid = JSON.parse(readFileSync(join(home, "paseo.pid"), "utf8")) as { serverId?: unknown };
    return typeof pid.serverId === "string" && pid.serverId ? pid.serverId : null;
  } catch {
    return null;
  }
}

const SHA = /^[0-9a-f]{40,64}$/;
export const shortRevision = (revision: string | null | undefined): string | null => (revision ? (SHA.test(revision) ? revision.slice(0, 7) : revision) : null);

function sourceOf(kind: string | undefined): InstallSource {
  return kind === "git" || kind === "npm" || kind === "directory" ? kind : "unknown";
}

// What the updater's JSON said about this plugin (one entry per plugin, ours by id).
function entryOf(stdout: string): Record<string, unknown> | null {
  try {
    const parsed = JSON.parse(stdout) as unknown;
    const list = Array.isArray(parsed) ? parsed : [parsed];
    return (list.find((item) => item && typeof item === "object" && (item as { id?: unknown }).id === PLUGIN_ID) as Record<string, unknown> | undefined) ?? null;
  } catch {
    return null;
  }
}

function lastLine(text: string | undefined): string | null {
  const lines = (text ?? "").split("\n").map((line) => line.trim()).filter(Boolean);
  return lines.length ? lines[lines.length - 1]!.replace(/^Error:\s*/, "") : null;
}

export const FOLDER_TEXT = "Installed from a folder on this host; update it there";

// The outcome of a finished run, from what the runner wrote.
export function runOutcome(record: RunRecord): { state: "updated" | "current" | "failed"; to: string | null; error: string | null } {
  const entry = entryOf(record.stdout ?? "");
  const outcome = entry?.outcome;
  if (outcome === "updated") {
    const plugin = entry!.plugin as Listed | undefined;
    return { state: "updated", to: shortRevision(plugin?.installation?.currentRevision ?? plugin?.commit ?? plugin?.npm?.version), error: null };
  }
  if (outcome === "current" || outcome === "installed-newer") return { state: "current", to: null, error: null };
  if (outcome === "local") return { state: "failed", to: null, error: FOLDER_TEXT };
  if (outcome === "error") return { state: "failed", to: null, error: typeof entry!.error === "string" && entry!.error ? entry!.error : "Paseo's updater reported an error" };
  if (record.exitCode === undefined) return { state: "failed", to: null, error: "The updater stopped without a result" };
  const said = lastLine(record.stderr);
  return { state: "failed", to: null, error: said ?? (record.exitCode === 0 ? "The updater said nothing about this plugin" : `The updater exited with code ${record.exitCode}`) };
}

// Files whose contents make the client bundle Paseo builds: the entry, client/ and shared/ (no tests).
function clientFiles(root: string): string[] {
  const files: string[] = [];
  const walk = (dir: string) => {
    let entries: import("node:fs").Dirent[];
    try {
      entries = readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      const path = join(dir, entry.name);
      if (entry.isDirectory()) {
        if (entry.name !== "node_modules") walk(path);
      } else if (/\.(ts|tsx|js|mjs|json)$/.test(entry.name) && !/\.test\.tsx?$/.test(entry.name)) files.push(path);
    }
  };
  for (const name of ["index.client.tsx", "index.client.ts"]) if (existsSync(join(root, name))) files.push(join(root, name));
  walk(join(root, "client"));
  walk(join(root, "shared"));
  return files.sort();
}

export function clientFingerprint(root: string): string | null {
  const files = clientFiles(root);
  if (!files.length) return null;
  const hash = createHash("sha256");
  for (const file of files) {
    hash.update(relative(root, file));
    hash.update("\0");
    hash.update(readFileSync(file));
    hash.update("\0");
  }
  return hash.digest("hex").slice(0, 16);
}

type Installed = NonNullable<PluginVersion["installed"]>;
type Check = NonNullable<PluginVersion["check"]>;

// One per plugin process. The installed version and client fingerprint can't change while this
// process lives (an update replaces the process), so they are read once.
export function createUpdater(deps: UpdateDeps) {
  const home = daemonHome(deps.env);
  const cli = paseoCli(deps.env, deps.argv1);
  const statePath = join(dataDir(deps.env), "update.json");
  const run = (args: string[], timeout = 60_000) => deps.exec(cli, ["--home", home!, ...args], { env: cliEnv(deps.env), timeout });

  // Whether this host can update itself, and why not.
  let ready: Promise<{ ok: true; listed: Listed } | { ok: false; reason: string }> | null = null;
  function readiness() {
    ready ??= (async () => {
      if (!home) return { ok: false as const, reason: NO_HOME };
      const own = await deps.serverId().catch(() => null);
      if (!own) return { ok: false as const, reason: NO_SERVER_ID };
      const theirs = homeServerId(home);
      if (!theirs || own !== theirs) return { ok: false as const, reason: OTHER_DAEMON };
      let listed: Listed | null = null;
      try {
        const { stdout } = await run(["plugin", "ls", PLUGIN_ID, "--json"], 30_000);
        const parsed = JSON.parse(stdout) as unknown;
        listed = ((Array.isArray(parsed) ? parsed : [parsed]) as Listed[]).find((item) => item?.id === PLUGIN_ID) ?? null;
      } catch (error) {
        return { ok: false as const, reason: `Couldn't ask this host's Paseo about its plugins: ${lastLine((error as Error).message) ?? "no answer"}` };
      }
      if (!listed) return { ok: false as const, reason: "This host's Paseo doesn't list the Multica plugin" };
      return { ok: true as const, listed };
    })();
    // A failure is asked again next time (the daemon may have been starting).
    void ready.then((result) => {
      if (!result.ok) ready = null;
    });
    return ready;
  }

  let installedInfo: Promise<{ installed: Installed; clientCode: string | null }> | null = null;
  function installed(listed: Listed) {
    installedInfo ??= (async () => {
      const source = sourceOf(listed.installation?.identity?.kind);
      const path = listed.path && isAbsolute(listed.path) ? listed.path : null;
      let revision = shortRevision(listed.installation?.currentRevision ?? listed.commit ?? listed.npm?.version);
      let date: string | null = null;
      let dateKind: Installed["dateKind"] = null;
      if (path && (source === "git" || source === "directory")) {
        // The commit's date (and, for a folder that is a checkout, its commit).
        try {
          const { stdout } = await deps.exec("git", ["-C", path, "log", "-1", "--format=%H %cI"], { env: cliEnv(deps.env), timeout: 10_000 });
          const [sha, when] = stdout.trim().split(" ");
          if (sha && SHA.test(sha)) {
            revision ??= shortRevision(sha);
            date = when ?? null;
            dateKind = "commit";
          }
        } catch {
          // not a checkout, or no git
        }
      } else if (path && source === "npm") {
        try {
          date = statSync(path).mtime.toISOString();
          dateKind = "installed";
        } catch {
          // gone
        }
      }
      let clientCode: string | null = null;
      try {
        clientCode = path ? clientFingerprint(path) : null;
      } catch {
        clientCode = null;
      }
      return { installed: { source, revision, date, dateKind }, clientCode };
    })();
    return installedInfo;
  }

  let check: Check | null = null;
  let checking: Promise<Check> | null = null;
  function checkNow(): Promise<Check> {
    checking ??= (async () => {
      const checkedAt = new Date(deps.now()).toISOString();
      try {
        const { stdout } = await run(["plugin", "update", PLUGIN_ID, "--check", "--json"]);
        const entry = entryOf(stdout);
        if (!entry) return { outcome: "error" as CheckOutcome, target: null, error: "Paseo's updater said nothing about this plugin", checkedAt };
        const outcome = (["update", "current", "installed-newer", "local", "error"] as const).find((value) => value === entry.outcome) ?? "error";
        const target = entry.target as { kind?: string; commit?: string; version?: string } | undefined;
        return { outcome, target: shortRevision(target?.commit ?? target?.version), error: outcome === "error" ? (typeof entry.error === "string" ? entry.error : "The check failed") : null, checkedAt };
      } catch (error) {
        return { outcome: "error" as CheckOutcome, target: null, error: lastLine((error as Error).message) ?? "The check failed", checkedAt };
      }
    })().then((result) => {
      check = result;
      checking = null;
      return result;
    });
    return checking;
  }

  function readRecord(): RunRecord | null {
    try {
      const record = JSON.parse(readFileSync(statePath, "utf8")) as RunRecord;
      return typeof record.startedAt === "string" ? record : null;
    } catch {
      return null;
    }
  }

  function writeRecord(record: RunRecord) {
    mkdirSync(dirname(statePath), { recursive: true });
    writeFileSync(`${statePath}.tmp`, JSON.stringify(record));
    renameSync(`${statePath}.tmp`, statePath);
  }

  function running(record: RunRecord | null): boolean {
    if (!record || record.finishedAt) return false;
    if (deps.now() - Date.parse(record.startedAt) > STALE_RUN_MS) return false;
    return record.pid === undefined || deps.alive(record.pid);
  }

  function updateOf(record: RunRecord | null): PluginVersion["update"] {
    if (!record) return null;
    if (running(record)) return { state: "running", startedAt: record.startedAt, finishedAt: null, from: record.from, to: null, error: null, recent: true };
    const finishedAt = record.finishedAt ?? null;
    const outcome = finishedAt ? runOutcome(record) : { state: "failed" as const, to: null, error: "The updater stopped without a result" };
    const ended = Date.parse(finishedAt ?? record.startedAt);
    return { state: outcome.state, startedAt: record.startedAt, finishedAt, from: record.from, to: outcome.to, error: outcome.error, recent: deps.now() - ended < RECENT_MS };
  }

  async function version(input: { check?: boolean; fresh?: boolean }): Promise<PluginVersion> {
    const readyNow = await readiness();
    const record = readRecord();
    const update = updateOf(record);
    if (!readyNow.ok) return { updatable: false, reason: readyNow.reason, installed: null, clientCode: null, check: null, update };
    const info = await installed(readyNow.listed);
    const folder = info.installed.source === "directory";
    if (input.check && !folder) {
      // A finished update (this process, or a failed one it outlived) makes the cached check stale.
      const finished = record?.finishedAt ? Date.parse(record.finishedAt) : 0;
      const age = check ? deps.now() - Date.parse(check.checkedAt) : Infinity;
      const fresh = check && age < (input.fresh ? FRESH_MIN_MS : CHECK_TTL_MS) && Date.parse(check.checkedAt) >= finished;
      if (!fresh && update?.state !== "running") await checkNow();
    }
    return {
      updatable: !folder,
      reason: folder ? FOLDER_TEXT : null,
      installed: info.installed,
      clientCode: info.clientCode,
      check,
      update,
    };
  }

  // Starts the update unless one runs (then joins it). One at a time per host: the record is written
  // before the runner starts, and a second call in the same moment waits for the first.
  let starting: Promise<PluginVersion> | null = null;
  async function apply(): Promise<PluginVersion> {
    if (starting) return starting;
    starting = (async () => {
      const readyNow = await readiness();
      if (!readyNow.ok) throw new Error(readyNow.reason);
      const info = await installed(readyNow.listed);
      if (info.installed.source === "directory") throw new Error(FOLDER_TEXT);
      if (!running(readRecord())) {
        const record: RunRecord = { startedAt: new Date(deps.now()).toISOString(), from: info.installed.revision };
        writeRecord(record);
        const pid = deps.startRunner(deps.execPath, ["-e", RUNNER, cli, home!, statePath, String(UPDATE_TIMEOUT_MS)], { ...cliEnv(deps.env), ELECTRON_RUN_AS_NODE: "1" });
        // The runner writes its own pid into the record first thing (nothing here writes after it
        // starts, so the two never race). One that didn't start is recorded as such.
        if (!pid) writeRecord({ ...record, finishedAt: new Date(deps.now()).toISOString(), exitCode: null, stderr: "Couldn't start the updater" });
        check = null;
      }
      return version({});
    })();
    try {
      return await starting;
    } finally {
      starting = null;
    }
  }

  return { version, apply, statePath, cli, home };
}

// The detached runner (node -e): waits for Paseo's updater and records what it said beside the
// record the plugin wrote. Arguments: the paseo CLI, the daemon home, the record's path, a timeout.
export const RUNNER = `
const { spawn } = require("node:child_process");
const fs = require("node:fs");
const [cli, home, file, timeout] = process.argv.slice(1);
const env = { ...process.env };
delete env.PASEO_HOST;
delete env.PASEO_PASSWORD;
let out = "";
let err = "";
let done = false;
const read = () => { try { return JSON.parse(fs.readFileSync(file, "utf8")); } catch { return {}; } };
const write = (record) => { fs.writeFileSync(file + ".tmp", JSON.stringify(record)); fs.renameSync(file + ".tmp", file); };
write({ ...read(), pid: process.pid });
const finish = (code, failure) => {
  if (done) return;
  done = true;
  clearTimeout(timer);
  write({ ...read(), finishedAt: new Date().toISOString(), exitCode: code, stdout: out.slice(-20000), stderr: ((failure ? failure + "\\n" : "") + err).slice(-4000) });
};
const child = spawn(cli, ["--home", home, "plugin", "update", "multica", "--yes", "--json"], { env, stdio: ["ignore", "pipe", "pipe"], windowsHide: true });
const timer = setTimeout(() => { child.kill(); finish(null, "The updater took too long and was stopped"); }, Number(timeout) || 600000);
child.stdout.on("data", (chunk) => { out += chunk; });
child.stderr.on("data", (chunk) => { err += chunk; });
child.on("error", (error) => finish(null, error.message));
child.on("close", (code) => finish(code));
`;
