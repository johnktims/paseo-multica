// Pure helpers for the connection settings: making a new connection from the form, and describing one.
import { DEFAULT_CONNECTION_ID, type Connection } from "../shared/contracts.ts";

// The workspace select's "no workspace id" choice: the profile's (or the CLI's) default workspace.
export const PROFILE_DEFAULT = "";

function slug(text: string): string {
  return text.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "") || "connection";
}

// A connection from the form, or null when it can't be added: no name, nothing that sets it apart
// from the default connection, or the same profile and workspace as one already there. Its id comes
// from the name, made unique.
export function newConnection(label: string, profile: string, workspace: string, existing: readonly Connection[]): Connection | null {
  const name = label.trim();
  const profileName = profile.trim() || null;
  const workspaceId = workspace.trim() || null;
  if (!name || (!profileName && !workspaceId)) return null;
  if (existing.some((item) => item.profile === profileName && item.workspaceId === workspaceId)) return null;
  const taken = new Set([DEFAULT_CONNECTION_ID, ...existing.map((item) => item.id)]);
  const base = slug(name);
  let id = base;
  for (let n = 2; taken.has(id); n++) id = `${base}-${n}`;
  return { id, label: name, profile: profileName, workspaceId };
}

// "Profile ops · Workspace Operations", naming the workspace when its name is known.
export function connectionHint(connection: Connection, workspaceNames: ReadonlyMap<string, string>): string {
  const parts = [connection.profile ? `Profile ${connection.profile}` : "Default login"];
  if (connection.workspaceId) parts.push(`Workspace ${workspaceNames.get(connection.workspaceId) ?? connection.workspaceId}`);
  else parts.push("its default workspace");
  return parts.join(" · ");
}
