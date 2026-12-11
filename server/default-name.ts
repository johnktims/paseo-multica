// The name of the default connection's workspace ("Lumen"), for the switcher and the settings: the
// CLI's own login names the workspace by id only, `workspace list` gives the names. Cached for a
// minute; null when the CLI can't say (the connection is then just "Default").
import { appLocation } from "./api.ts";
import { runMultica } from "./cli.ts";
import { DEFAULT_CONNECTION, withConnection } from "./connection.ts";

const CACHE_MS = 60_000;
let cached: { at: number; name: string | null } | null = null;

export async function defaultWorkspaceName(now = Date.now()): Promise<string | null> {
  if (cached && now - cached.at < CACHE_MS) return cached.name;
  const name = await withConnection(DEFAULT_CONNECTION, async () => {
    const { workspaceId } = await appLocation();
    if (!workspaceId) return null;
    const workspaces = (await runMultica(["workspace", "list"])) as { id: string; name: string }[];
    return workspaces.find((workspace) => workspace.id === workspaceId)?.name || null;
  }).catch(() => null);
  cached = { at: now, name };
  return name;
}

export function resetDefaultWorkspaceName(): void {
  cached = null;
}
