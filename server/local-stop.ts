// Stopping an agent's running turn for a local connection (issue #89). The plugin SDK's agent handle
// has no stop: a newer SDK's is used when it appears (stop, interrupt or cancel on the handle);
// until then the `paseo` CLI stops it, against the daemon this plugin runs under and no other:
//   - The daemon's home comes from PASEO_HOME, which Paseo sets for its plugin processes. Without
//     it the plugin can't tell which daemon it belongs to, so Stop is off (with that reason) rather
//     than guessing at the default home.
//   - The CLI is the one Paseo names in PASEO_CLI (an absolute path), else `paseo` on PATH, run with
//     `--home <that home>` and without PASEO_HOST/PASEO_PASSWORD, so nothing can point it elsewhere.
//   - Before stopping, `paseo --home <home> inspect <id>` must show the same agent (Paseo agent ids
//     are UUIDs): if it doesn't, that CLI reaches another daemon and nothing is stopped.
import { execCommand } from "@getpaseo/plugin/server";
import { existsSync } from "node:fs";
import { isAbsolute, join } from "node:path";
import type { AgentHandle } from "./paseo-api.ts";

export interface StopSupport {
  available: boolean;
  reason: string | null;
}

export const NO_DAEMON_HOME = "Stop isn't available: this host's Paseo didn't tell the plugin which daemon it runs under (no PASEO_HOME)";

const SDK_STOPS = ["stop", "interrupt", "cancel"] as const;

function sdkStop(handle: AgentHandle): (() => Promise<unknown>) | null {
  const record = handle as unknown as Record<string, unknown>;
  for (const name of SDK_STOPS) {
    const method = record[name];
    if (typeof method === "function") return () => (method as () => Promise<unknown>).call(handle);
  }
  return null;
}

function daemonHome(env: NodeJS.ProcessEnv): string | null {
  const home = env.PASEO_HOME;
  return home && isAbsolute(home) && existsSync(home) ? home : null;
}

function cliOf(env: NodeJS.ProcessEnv): string {
  const named = env.PASEO_CLI;
  return named && isAbsolute(named) && existsSync(named) ? named : "paseo";
}

function cliEnv(env: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
  const clean = { ...env };
  delete clean.PASEO_HOST;
  delete clean.PASEO_PASSWORD;
  return clean;
}

// Whether Stop can work, without running anything. A handle (any agent's) says whether the SDK
// has its own stop.
export function stopSupport(handle: AgentHandle | null, env: NodeJS.ProcessEnv = process.env): StopSupport {
  if (handle && sdkStop(handle)) return { available: true, reason: null };
  const home = daemonHome(env);
  if (!home) return { available: false, reason: NO_DAEMON_HOME };
  if (!existsSync(join(home, "paseo.pid"))) return { available: false, reason: "Stop isn't available: the plugin can't find its daemon in its home" };
  return { available: true, reason: null };
}

export type Exec = (command: string, args: string[], options: { env: NodeJS.ProcessEnv; timeout: number }) => Promise<{ stdout: string; stderr: string }>;

// Stops the agent's running turn. Resolves once Paseo has stopped it.
export async function stopAgent(handle: AgentHandle, agentId: string, options: { env?: NodeJS.ProcessEnv; exec?: Exec } = {}): Promise<"sdk" | "cli"> {
  const sdk = sdkStop(handle);
  if (sdk) {
    await sdk();
    return "sdk";
  }
  const env = options.env ?? process.env;
  const exec: Exec = options.exec ?? ((command, args, execOptions) => execCommand(command, args, execOptions));
  const support = stopSupport(null, env);
  if (!support.available) throw new Error(support.reason!);
  const home = daemonHome(env)!;
  const cli = cliOf(env);
  const run = (args: string[]) => exec(cli, ["--home", home, ...args], { env: cliEnv(env), timeout: 15_000 });
  let inspected: { Id?: string; id?: string };
  try {
    inspected = JSON.parse((await run(["inspect", agentId, "--json"])).stdout) as { Id?: string; id?: string };
  } catch (error) {
    throw new Error(`Couldn't reach this host's Paseo to stop the agent: ${(error as Error).message}`);
  }
  if ((inspected.Id ?? inspected.id) !== agentId) throw new Error("Didn't stop: the paseo CLI reached a daemon that doesn't have this agent");
  // An agent that finished meanwhile isn't stopped (agentIds is empty); either way it isn't running.
  await run(["stop", agentId, "--json"]);
  return "cli";
}
