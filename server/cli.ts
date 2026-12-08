import { execCommand, spawnProcess } from "@getpaseo/plugin/server";
import { existsSync } from "node:fs";
import { connectionArgs } from "./connection.ts";

const HOMEBREW_MULTICA = "/opt/homebrew/bin/multica";
// PASEO_MULTICA_BIN lets the dev harness point the plugin at its fake CLI.
const multicaBinary = process.env.PASEO_MULTICA_BIN || (existsSync(HOMEBREW_MULTICA) ? HOMEBREW_MULTICA : "multica");

export function runMultica(args: string[]): Promise<unknown> {
  return runMulticaExact([...args, "--output", "json"]);
}

// Every call carries the current connection's --profile / --workspace-id (none for the default).
export async function runMulticaExact(args: string[]): Promise<unknown> {
  try {
    const { stdout } = await execCommand(multicaBinary, [...args, ...connectionArgs()], {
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
    const child = spawnProcess(multicaBinary, [...args, "--output", "json", ...connectionArgs()], { stdio: "pipe", timeout: 30_000 });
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
