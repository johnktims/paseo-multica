// What the client needs to recognise this connection's tickets in text (issue #126): the web app's
// address from the CLI config, the workspace's slug in that app's paths (`workspace list`), and the
// ticket key prefixes in use (one `issue list` page of identifiers). Each part fails on its own: a
// config without `app_url` still gives prefixes, so bare keys work.
import type { RpcOutput } from "@getpaseo/plugin";
import type { linkScopeRpc } from "../shared/contracts.ts";
import { appLocation } from "./api.ts";
import { runMultica } from "./cli.ts";

export function keyPrefixes(identifiers: readonly unknown[]): string[] {
  const prefixes = new Set<string>();
  for (const identifier of identifiers) {
    const match = typeof identifier === "string" ? /^([A-Z][A-Z0-9]{0,9})-\d+$/.exec(identifier) : null;
    if (match) prefixes.add(match[1]);
  }
  return [...prefixes].sort();
}

export async function getLinkScope(): Promise<RpcOutput<typeof linkScopeRpc>> {
  const location = await appLocation().catch(() => ({ appUrl: null, workspaceId: null }));
  const [workspaceSlug, prefixes] = await Promise.all([
    location.appUrl && location.workspaceId
      ? (runMultica(["workspace", "list"]) as Promise<{ id: string; slug?: string }[]>).then(
          (workspaces) => workspaces.find((workspace) => workspace.id === location.workspaceId)?.slug ?? null,
          () => null,
        )
      : null,
    (runMultica(["issue", "list", "--limit", "100", "--offset", "0", "--fields", "identifier"]) as Promise<{ issues?: { identifier?: unknown }[] }>).then(
      (page) => keyPrefixes((page.issues ?? []).map((issue) => issue.identifier)),
      () => [] as string[],
    ),
  ]);
  return { appUrl: location.appUrl, workspaceSlug, prefixes };
}
