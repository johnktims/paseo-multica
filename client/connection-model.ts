// Pure helpers for the connection settings: making a new connection from the form, and describing one.
import { DEFAULT_CONNECTION_ID, isLocalConnection, LOCAL_CONNECTION_ID, type Connection } from "../shared/contracts.ts";

// The workspace select's "no workspace id" choice: the profile's (or the CLI's) default workspace.
export const PROFILE_DEFAULT = "";

function slug(text: string): string {
  return text.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "") || "connection";
}

const randomSuffix = () => Math.random().toString(36).slice(2, 6).padEnd(4, "0");

// Why the form can't be added yet, in words for the hint under Add; null when it can. The first
// reason is the plain one ("Needs a name, ..."), which the hint also shows before anything is typed.
export const NEEDS_HINT = "Needs a name, and a profile or a workspace.";

export function connectionIssue(label: string, profile: string, workspace: string, existing: readonly Connection[], reserved: readonly string[] = []): string | null {
  const name = label.trim();
  const profileName = profile.trim() || null;
  const workspaceId = workspace.trim() || null;
  if (!name) return NEEDS_HINT;
  const sameName = [...existing.map((item) => item.label), ...reserved].some((other) => other.trim().toLowerCase() === name.toLowerCase());
  if (sameName) return `A connection named ${name} already exists. Pick another name.`;
  if (!profileName && !workspaceId) return NEEDS_HINT;
  const same = existing.find((item) => item.profile === profileName && item.workspaceId === workspaceId);
  if (same) return `${profileName ? `Profile ${profileName}` : "That workspace"} is already added as ${same.label}.`;
  return null;
}

// A connection from the form, or null when it can't be added (connectionIssue says why). Its id is
// the name plus a random suffix: removing "Ops" and adding a new "Ops" must not reuse the old id,
// or per-device prefs, the last ticket and cached data would point the old ones at the new instance.
export function newConnection(label: string, profile: string, workspace: string, existing: readonly Connection[], suffix: () => string = randomSuffix, reserved: readonly string[] = []): Connection | null {
  if (connectionIssue(label, profile, workspace, existing, reserved)) return null;
  const name = label.trim();
  const profileName = profile.trim() || null;
  const workspaceId = workspace.trim() || null;
  const taken = new Set([DEFAULT_CONNECTION_ID, ...existing.map((item) => item.id)]);
  const base = slug(name);
  let id = `${base}-${suffix()}`;
  while (taken.has(id)) id = `${base}-${suffix()}`;
  return { id, label: name, profile: profileName, workspaceId };
}

// Renaming: the new label, or why not. Names stay unique, the connection's own included.
export function renameIssue(id: string, label: string, existing: readonly Connection[], reserved: readonly string[] = []): string | null {
  const name = label.trim();
  if (!name) return "A connection needs a name.";
  const others = [...existing.filter((item) => item.id !== id).map((item) => item.label), ...reserved];
  return others.some((other) => other.trim().toLowerCase() === name.toLowerCase()) ? `A connection named ${name} already exists. Pick another name.` : null;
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
