import { execCommand } from "@getpaseo/plugin/server";
import { existsSync } from "node:fs";
import { noteGh, perfEnabled } from "./perf.ts";

const GH_CANDIDATES = ["/opt/homebrew/bin/gh", "/usr/local/bin/gh", "/usr/bin/gh"];
// PASEO_GH_BIN lets the dev harness point the plugin at its fake gh. It wins over the usual
// install locations, so a real gh in /usr/bin can't be picked up by mistake.
const ghPath = process.env.PASEO_GH_BIN || GH_CANDIDATES.find((path) => existsSync(path)) || "gh";
const ENV = { ...process.env, GH_PROMPT_DISABLED: "1", GH_PAGER: "cat", NO_COLOR: "1" };
const MAX_BUFFER = 64 * 1024 * 1024;

export async function gh(args: string[], timeout = 60_000): Promise<string> {
  const started = perfEnabled ? performance.now() : 0;
  try {
    const { stdout } = await execCommand(ghPath, args, { timeout, env: ENV, maxBuffer: MAX_BUFFER });
    if (perfEnabled) noteGh(args, performance.now() - started, Buffer.byteLength(stdout));
    return stdout;
  } catch (error) {
    const e = error as { stderr?: string; message?: string };
    throw new Error((e.stderr?.trim() || e.message || String(error)).slice(0, 500));
  }
}

export type GraphqlVariables = Record<string, string | number | boolean | null>;

// `gh api graphql` arguments: strings go with -f (sent as-is), everything else with -F, which gh
// turns into a number, boolean or null.
export function graphqlArgs(query: string, variables: GraphqlVariables = {}): string[] {
  const args = ["api", "graphql", "-f", `query=${query}`];
  for (const [name, value] of Object.entries(variables)) {
    if (typeof value === "string") args.push("-f", `${name}=${value}`);
    else args.push("-F", `${name}=${value === null ? "null" : String(value)}`);
  }
  return args;
}

export async function graphql<T>(query: string, variables: GraphqlVariables = {}): Promise<T> {
  const result = JSON.parse(await gh(graphqlArgs(query, variables), 120_000)) as { data: T; errors?: { message: string }[] };
  if (result.errors?.length && !result.data) throw new Error(result.errors.map((e) => e.message).join("; "));
  return result.data;
}
