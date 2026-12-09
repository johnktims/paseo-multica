// Pure helpers for the connection settings: making a new connection from the form, and describing one.
import { DEFAULT_CONNECTION_ID, isLocalConnection, LOCAL_CONNECTION_ID, type Connection } from "../shared/contracts.ts";

// The workspace select's "no workspace id" choice: the profile's (or the CLI's) default workspace.
export const PROFILE_DEFAULT = "";

function slug(text: string): string {
  return text.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "") || "connection";
}

const randomSuffix = () => Math.random().toString(36).slice(2, 6).padEnd(4, "0");

// A connection from the form, or null when it can't be added: no name, nothing that sets it apart
// from the default connection, or the same profile and workspace as one already there. Its id is
// the name plus a random suffix: removing "Ops" and adding a new "Ops" must not reuse the old id,
// or per-device prefs, the last ticket and cached data would point the old ones at the new instance.
export function newConnection(label: string, profile: string, workspace: string, existing: readonly Connection[], suffix: () => string = randomSuffix): Connection | null {
  const name = label.trim();
  const profileName = profile.trim() || null;
  const workspaceId = workspace.trim() || null;
  if (!name || (!profileName && !workspaceId)) return null;
  if (existing.some((item) => item.profile === profileName && item.workspaceId === workspaceId)) return null;
  const taken = new Set([DEFAULT_CONNECTION_ID, ...existing.map((item) => item.id)]);
  const base = slug(name);
  let id = `${base}-${suffix()}`;
  while (taken.has(id)) id = `${base}-${suffix()}`;
  return { id, label: name, profile: profileName, workspaceId };
}

// The "Local (Paseo)" connection: this host's own Paseo workspaces and agents as tickets. Null when
// the host already has it.
export function localConnection(existing: readonly Connection[]): Connection | null {
  if (existing.some((item) => isLocalConnection(item) || item.id === LOCAL_CONNECTION_ID)) return null;
  return { id: LOCAL_CONNECTION_ID, label: "Local", profile: null, workspaceId: null, type: "paseo" };
}

// "Profile ops · Workspace Operations", naming the workspace when its name is known.
export function connectionHint(connection: Connection, workspaceNames: ReadonlyMap<string, string>): string {
  if (isLocalConnection(connection)) return "Local (Paseo) · this host's workspaces and agents, no Multica";
  const parts = [connection.profile ? `Profile ${connection.profile}` : "Default login"];
  if (connection.workspaceId) parts.push(`Workspace ${workspaceNames.get(connection.workspaceId) ?? connection.workspaceId}`);
  else parts.push("its default workspace");
  return parts.join(" · ");
}
