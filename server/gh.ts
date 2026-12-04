import { execCommand } from "@getpaseo/plugin/server";
import { existsSync } from "node:fs";

const GH_CANDIDATES = ["/opt/homebrew/bin/gh", "/usr/local/bin/gh", "/usr/bin/gh"];
const ghPath = GH_CANDIDATES.find((path) => existsSync(path)) ?? "gh";
const ENV = { ...process.env, GH_PROMPT_DISABLED: "1", GH_PAGER: "cat", NO_COLOR: "1" };
const MAX_BUFFER = 64 * 1024 * 1024;

export async function gh(args: string[], timeout = 60_000): Promise<string> {
  try {
    const { stdout } = await execCommand(ghPath, args, { timeout, env: ENV, maxBuffer: MAX_BUFFER });
    return stdout;
  } catch (error) {
    const e = error as { stderr?: string; message?: string };
    throw new Error((e.stderr?.trim() || e.message || String(error)).slice(0, 500));
  }
}

export async function graphql<T>(query: string): Promise<T> {
  const result = JSON.parse(await gh(["api", "graphql", "-f", `query=${query}`])) as { data: T; errors?: { message: string }[] };
  if (result.errors?.length && !result.data) throw new Error(result.errors.map((e) => e.message).join("; "));
  return result.data;
}
