// Shared by dev-daemon.sh and perf.mjs. Only the selected workspace id goes to stdout.
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";

export const multicaBin = process.env.MULTICA_CLI_PATH || "multica";

function readCli(args) {
  try {
    return execFileSync(multicaBin, args, { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
  } catch {
    // Never include config output in a diagnostic.
    throw new Error(`Cannot run multica ${args.join(" ")}. Refusing real Multica mode.`);
  }
}

function localServer(value) {
  if (!URL.canParse(value)) return false;
  const url = new URL(value);
  return ["http:", "https:"].includes(url.protocol) && ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname);
}

export function realWorkspaceId() {
  // config show is text only. Check the CLI's server override too, before even listing workspaces.
  const server = readCli(["config", "show"]).match(/^[ \t]*server_url:[ \t]*(\S+)/m)?.[1];
  if (!localServer(server) || (process.env.MULTICA_SERVER_URL && !localServer(process.env.MULTICA_SERVER_URL))) {
    throw new Error("Refusing real Multica mode. multica config show must report a localhost server_url and any MULTICA_SERVER_URL must also be local.");
  }

  const slug = process.env.PASEO_DEV_REAL_WORKSPACE || "testbed";
  const workspaces = JSON.parse(readCli(["workspace", "list", "--output", "json"]));
  const workspace = Array.isArray(workspaces) && workspaces.find((item) => item?.slug === slug);
  if (typeof workspace?.id !== "string" || !/^[a-z0-9][a-z0-9-]*$/i.test(workspace.id)) {
    throw new Error(`Refusing real Multica mode. No accessible workspace with slug "${slug}" in multica workspace list.`);
  }
  return workspace.id;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  try {
    console.log(realWorkspaceId());
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
