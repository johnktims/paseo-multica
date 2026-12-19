import { execCommand, spawnProcess } from "@getpaseo/plugin/server";
import { existsSync, statSync } from "node:fs";
import { delimiter, isAbsolute, join } from "node:path";
import { configPath } from "./api.ts";
import { connectionArgs } from "./connection.ts";
import { noteSpawn, perfEnabled } from "./perf.ts";

const HOMEBREW_MULTICA = "/opt/homebrew/bin/multica";
// PASEO_MULTICA_BIN lets the dev harness point the plugin at its fake CLI.
const multicaBinary = process.env.PASEO_MULTICA_BIN || (existsSync(HOMEBREW_MULTICA) ? HOMEBREW_MULTICA : "multica");

function executable(path: string): boolean {
  try {
    return statSync(path).isFile();
  } catch {
    return false;
  }
}

// Whether this host has Multica set up for the plugin: the CLI (PASEO_MULTICA_BIN, Homebrew's, or
// one on PATH) and its login config. Only whether the files exist is checked; the config isn't read.
export function multicaInstalled(env: NodeJS.ProcessEnv = process.env): boolean {
  const bin = env.PASEO_MULTICA_BIN;
  const found = bin
    ? isAbsolute(bin) ? executable(bin) : false
    : executable(HOMEBREW_MULTICA) || (env.PATH ?? "").split(delimiter).some((dir) => dir && (executable(join(dir, "multica")) || executable(join(dir, "multica.exe"))));
  return found && existsSync(configPath(env));
}

// The command flags the plugin passes, and which of them take a value as the next argument.
// Anything else that looks like a flag before "--" is refused, so a value that slipped past the
// contracts (an id such as "--workspace-id=x") can never be read as one. The connection's global
// flags are added in front afterwards, never by a command.
const VALUE_FLAGS = new Set([
  "output", "limit", "offset", "fields", "project", "to-id", "assignee-id", "issue", "until", "parent", "title", "status", "priority",
  "due-date", "start-date", "blocked-by", "remove-blocked-by", "updated-since", "updated-until", "idempotency-key",
  "steer", "thread", "since", "attachment", "tail", "before", "before-id",
]);
const SWITCHES = new Set([
  "active", "activity-only", "all", "completed", "content-stdin", "description-stdin", "include-closed", "no-start", "read",
  "unassign", "unread", "archived", "snoozed", "yes", "full", "roots-only", "summary",
]);

export function checkArgs(args: string[]): void {
  for (let i = 0; i < args.length; i++) {
    const arg = args[i]!;
    if (arg === "--") return;
    if (!arg.startsWith("-")) continue;
    const [name, value] = arg.startsWith("--") ? [arg.slice(2).split("=")[0]!, arg.includes("=")] : [arg, false];
    if (VALUE_FLAGS.has(name)) {
      if (!value) i++;
    } else if (!SWITCHES.has(name)) throw new Error(`Refusing to pass "${arg}" to multica: it isn't a flag the plugin uses`);
  }
}

// The connection's global flags go first and `--output json` before any "--": everything after
// "--" is positional (a search query), so a flag placed there would be read as part of it.
export function multicaArgs(args: string[], json: boolean): string[] {
  const end = args.indexOf("--");
  const head = end === -1 ? args : args.slice(0, end);
  const tail = end === -1 ? [] : args.slice(end);
  const command = [...head, ...(json ? ["--output", "json"] : []), ...tail];
  checkArgs(command);
  return [...connectionArgs(), ...command];
}

// A command that has no --output flag (`issue comment delete`), whose answer is a line of text.
export async function runMulticaText(args: string[]): Promise<string> {
  const { stdout } = await execCommand(multicaBinary, multicaArgs(args, false), { timeout: 30_000, maxBuffer: 1024 * 1024 }).catch((error: unknown) => {
    const stderr = (error as { stderr?: string }).stderr?.trim();
    throw new Error(`multica ${args.slice(0, 3).join(" ")} failed: ${stderr || (error as Error).message}`);
  });
  return stdout;
}

// Every call carries the current connection's --profile / --workspace-id (none for the default).
export function runMultica(args: string[], timeout = 30_000): Promise<unknown> {
  return execMultica(multicaArgs(args, true), args, timeout);
}

async function execMultica(full: string[], args: string[], timeout: number): Promise<unknown> {
  const started = perfEnabled ? performance.now() : 0;
  try {
    const { stdout } = await execCommand(multicaBinary, full, {
      timeout,
      maxBuffer: 32 * 1024 * 1024,
    });
    if (perfEnabled) noteSpawn(args, performance.now() - started, Buffer.byteLength(stdout));
    return stdout.trim() ? JSON.parse(stdout) : null;
  } catch (error) {
    const stderr = (error as { stderr?: string }).stderr?.trim();
    throw new Error(`multica ${args.slice(0, 2).join(" ")} failed: ${stderr || (error as Error).message}`);
  }
}

// The result of a call that also reports on stderr (`issue comment add` says there whether an
// earlier attempt had already posted the comment).
export interface StdinResult {
  output: unknown;
  stderr: string;
}

// Every call runs in its own process, at once: there is no queue in which a write could wait behind
// slow reads (a ticket's transcripts while an agent works). server/harness.test.ts checks that.
export function runMulticaWithStdin(args: string[], input: string, options: { timeoutMs?: number; cwd?: string } = {}): Promise<StdinResult> {
  const timeoutMs = options.timeoutMs ?? 30_000;
  return new Promise((resolve, reject) => {
    let full: string[];
    try {
      full = multicaArgs(args, true);
    } catch (error) {
      return reject(error);
    }
    const started = perfEnabled ? performance.now() : 0;
    const child = spawnProcess(multicaBinary, full, { stdio: "pipe", ...(options.cwd ? { cwd: options.cwd } : {}) });
    let stdout = "";
    let stderr = "";
    let timedOut = false;
    const timer = setTimeout(() => {
      timedOut = true;
      child.kill("SIGTERM");
    }, timeoutMs);
    child.stdout.setEncoding("utf8").on("data", (chunk: string) => (stdout += chunk));
    child.stderr.setEncoding("utf8").on("data", (chunk: string) => (stderr += chunk));
    child.on("error", (error) => {
      clearTimeout(timer);
      reject(error);
    });
    child.on("close", (code) => {
      clearTimeout(timer);
      if (perfEnabled) noteSpawn(args, performance.now() - started, Buffer.byteLength(stdout));
      const what = `multica ${args.slice(0, 3).join(" ")}`;
      if (timedOut) return reject(new CliTimeoutError(`${what} got no answer within ${Math.round(timeoutMs / 1000)} seconds`));
      if (code !== 0) return reject(new Error(`${what} failed: ${stderr.trim() || `exit ${code}`}`));
      try {
        resolve({ output: stdout.trim() ? JSON.parse(stdout) : null, stderr });
      } catch {
        reject(new Error(`${what} returned invalid JSON`));
      }
    });
    child.stdin.end(input);
  });
}

export class CliTimeoutError extends Error {}
