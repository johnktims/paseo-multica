import { execCommand, spawnProcess } from "@getpaseo/plugin/server";
import { existsSync } from "node:fs";
import { connectionArgs } from "./connection.ts";

const HOMEBREW_MULTICA = "/opt/homebrew/bin/multica";
// PASEO_MULTICA_BIN lets the dev harness point the plugin at its fake CLI.
const multicaBinary = process.env.PASEO_MULTICA_BIN || (existsSync(HOMEBREW_MULTICA) ? HOMEBREW_MULTICA : "multica");

// The command flags the plugin passes, and which of them take a value as the next argument.
// Anything else that looks like a flag before "--" is refused, so a value that slipped past the
// contracts (an id such as "--workspace-id=x") can never be read as one. The connection's global
// flags are added in front afterwards, never by a command.
const VALUE_FLAGS = new Set([
  "output", "limit", "offset", "fields", "project", "to-id", "issue", "until", "parent", "title", "status", "priority",
  "due-date", "start-date", "blocked-by", "remove-blocked-by", "updated-since", "updated-until",
]);
const SWITCHES = new Set([
  "active", "activity-only", "all", "completed", "content-stdin", "description-stdin", "include-closed", "no-start", "read",
  "unassign", "unread", "archived", "snoozed", "yes",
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

// Every call carries the current connection's --profile / --workspace-id (none for the default).
export function runMultica(args: string[]): Promise<unknown> {
  return execMultica(multicaArgs(args, true), args);
}

async function execMultica(full: string[], args: string[]): Promise<unknown> {
  try {
    const { stdout } = await execCommand(multicaBinary, full, {
      timeout: 30_000,
      maxBuffer: 32 * 1024 * 1024,
    });
    return stdout.trim() ? JSON.parse(stdout) : null;
  } catch (error) {
    const stderr = (error as { stderr?: string }).stderr?.trim();
    throw new Error(`multica ${args.slice(0, 2).join(" ")} failed: ${stderr || (error as Error).message}`);
  }
}

export function runMulticaWithStdin(args: string[], input: string): Promise<unknown> {
  return new Promise((resolve, reject) => {
    let full: string[];
    try {
      full = multicaArgs(args, true);
    } catch (error) {
      return reject(error);
    }
    const child = spawnProcess(multicaBinary, full, { stdio: "pipe", timeout: 30_000 });
    let stdout = "";
    let stderr = "";
    child.stdout.setEncoding("utf8").on("data", (chunk: string) => (stdout += chunk));
    child.stderr.setEncoding("utf8").on("data", (chunk: string) => (stderr += chunk));
    child.on("error", reject);
    child.on("close", (code) => {
      if (code !== 0) return reject(new Error(`multica ${args.slice(0, 3).join(" ")} failed: ${stderr.trim() || `exit ${code}`}`));
      try {
        resolve(stdout.trim() ? JSON.parse(stdout) : null);
      } catch {
        reject(new Error(`multica ${args.slice(0, 3).join(" ")} returned invalid JSON`));
      }
    });
    child.stdin.end(input);
  });
}
