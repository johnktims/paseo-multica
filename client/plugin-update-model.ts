// What each host's row in Settings → Plugin version says (issue #189), from what its copy of the plugin
// answered (shared/plugin-update.ts), what this page asked for and which client code the page runs
// for that host. Pure, so client/plugin-update-model.test.ts covers every state.
import { MANUAL_UPDATE_COMMAND, type PluginVersion } from "../shared/plugin-update.ts";

export type RowKind =
  | "loading" // no answer yet
  | "unreachable" // the host is offline
  | "manual" // its plugin predates this: update it by hand
  | "cannot" // can't be updated from here (a folder install, no PASEO_HOME, ...)
  | "check-failed"
  | "current"
  | "available"
  | "updating"
  | "updated"
  | "reload" // updated, but this page still runs the old screens for it
  | "failed";

export interface HostRow {
  hostId: string;
  name: string;
  kind: RowKind;
  // "Up to date", "Couldn't update: …"
  text: string;
  // The version line: "a1b2c3d · Mar 10, 2026 · Git", with "→ e4f5a6b" when newer is available.
  version: string | null;
  canUpdate: boolean;
}

export interface RowInput {
  hostId: string;
  name: string;
  // Paseo has the host connected.
  online: boolean;
  // Its copy of the plugin registered with this page (client/host-links.ts).
  linked: boolean;
  // How long the page has waited for the host's plugin to register (it loads after the host connects).
  waitedMs: number;
  version: PluginVersion | null;
  // The version call's last error, if it failed (a plugin without the RPC: "Unknown plugin RPC").
  error: string | null;
  // This page asked to update the host at this time (its own clock) and hasn't yet had an answer
  // showing the run finished (client/plugin-update-data.ts clears it).
  pendingSince: number | null;
  // The update call itself failed (refused before anything ran).
  applyError: string | null;
  // The client code fingerprint this page's copy of the plugin for the host was loaded with;
  // undefined when unknown (an older copy, or not asked yet).
  loadedCode: string | null | undefined;
  // Since when this page has seen the host serve other client code than it runs (its own clock).
  mismatchSince: number | null;
  now: number;
}

// Paseo swaps a host's client code in by itself after a plugin reload; give it this long before
// saying a reload is needed.
export const RELOAD_GRACE_MS = 20_000;
// A requested update the host never took up (or never answered about) is called failed after this.
export const PENDING_TIMEOUT_MS = 5 * 60_000;
// The plugin registers a moment after its host connects.
export const LINK_GRACE_MS = 10_000;

export const MANUAL_TEXT = `Can't be updated from here: update this host once by hand (${MANUAL_UPDATE_COMMAND})`;
export const FOLDER_ROW_TEXT = "Can't be updated from here: installed from a folder on this host; update it there";

// A host whose plugin has no such RPC answers like this (whatever words that Paseo uses; 0.20.3 says
// "Plugin multica does not contribute RPC multica.plugin.version").
export const unknownRpc = (message: string) => /unknown|not found|no handler|not registered|unsupported|does not contribute/i.test(message);

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
export function shortDate(iso: string | null): string | null {
  if (!iso) return null;
  const time = Date.parse(iso);
  if (!Number.isFinite(time)) return null;
  const date = new Date(time);
  return `${MONTHS[date.getUTCMonth()]} ${date.getUTCDate()}, ${date.getUTCFullYear()}`;
}

const SOURCE_NAMES = { git: "Git", npm: "npm", directory: "folder", unknown: null } as const;

export function versionLine(version: PluginVersion | null, withTarget: boolean): string | null {
  const installed = version?.installed;
  if (!installed) return null;
  const when = shortDate(installed.date);
  const parts = [
    installed.revision ?? "unknown version",
    when ? (installed.dateKind === "installed" ? `installed ${when}` : when) : null,
    SOURCE_NAMES[installed.source],
  ].filter(Boolean);
  const target = withTarget && version?.check?.outcome === "update" && version.check.target ? ` → ${version.check.target}` : "";
  return `${parts.join(" · ")}${target}`;
}

export function hostRow(input: RowInput): HostRow {
  const base = { hostId: input.hostId, name: input.name };
  const { version } = input;
  const line = (withTarget = false) => versionLine(version, withTarget);
  const row = (kind: RowKind, text: string, canUpdate = false, withTarget = false): HostRow => ({ ...base, kind, text, version: line(withTarget), canUpdate });
  const updateOffered = version?.check?.outcome === "update" && version.updatable;

  if (input.applyError) return row("failed", `Couldn't update: ${input.applyError}`, updateOffered);
  // Asked here: until an answer shows the run finished, it is updating (the host's plugin reloads
  // meanwhile, so its calls fail for a moment).
  if (input.pendingSince !== null) {
    if (input.now - input.pendingSince > PENDING_TIMEOUT_MS) return row("failed", "Couldn't update: no answer from the host", updateOffered);
    if (input.error || !version?.update || version.update.state === "running") return row("updating", "Updating…");
  }
  // Offline: whatever it said last may be stale. (Hosts connect a moment after the page opens.)
  if (!input.online) return input.waitedMs < LINK_GRACE_MS ? row("loading", "Checking…") : row("unreachable", "Unreachable");
  if (!input.linked && !version) return input.waitedMs < LINK_GRACE_MS ? row("loading", "Checking…") : row("manual", MANUAL_TEXT);
  if (input.error && !version) return unknownRpc(input.error) ? row("manual", MANUAL_TEXT) : row("check-failed", `Couldn't check: ${input.error}`);
  if (!version) return row("loading", "Checking…");
  const update = version.update;
  if (update?.state === "running") return row("updating", "Updating…");
  if (update?.recent && update.state === "failed") return row("failed", `Couldn't update: ${update.error ?? "the updater failed"}`, updateOffered, true);
  // This page runs other screens than the host now serves (Paseo didn't swap them in).
  const stale = input.loadedCode && version.clientCode && input.loadedCode !== version.clientCode && input.mismatchSince !== null && input.now - input.mismatchSince > RELOAD_GRACE_MS;
  if (stale) return row("reload", "Reload to finish");
  if (update?.recent && update.state === "updated" && version.check?.outcome !== "update") return row("updated", "Updated");
  if (!version.updatable) return row("cannot", version.installed?.source === "directory" ? FOLDER_ROW_TEXT : `Can't be updated from here: ${version.reason ?? "this host's Paseo can't run its updater"}`);
  const check = version.check;
  if (!check) return row("loading", "Checking…");
  switch (check.outcome) {
    case "update":
      return row("available", "Update available", true, true);
    case "current":
    case "installed-newer":
      return row("current", "Up to date");
    case "local":
      return row("cannot", FOLDER_ROW_TEXT);
    default:
      return row("check-failed", `Couldn't check for updates: ${check.error ?? "the check failed"}`);
  }
}

// The quiet line where a mismatch shows (the settings tabs, the inbox's "needs a plugin update"):
// null when there is nothing to say.
export function noticeText(rows: readonly HostRow[]): { text: string; action: "update" | "reload" | null; hostIds: string[] } | null {
  const names = (list: readonly HostRow[]) => {
    const all = list.map((item) => item.name);
    return all.length <= 1 ? (all[0] ?? "") : `${all.slice(0, -1).join(", ")} and ${all[all.length - 1]}`;
  };
  const updating = rows.filter((item) => item.kind === "updating");
  if (updating.length) return { text: `Updating the Multica plugin on ${names(updating)}…`, action: null, hostIds: updating.map((item) => item.hostId) };
  const reload = rows.filter((item) => item.kind === "reload");
  if (reload.length) return { text: `The Multica plugin on ${names(reload)} was updated. Reload to finish.`, action: "reload", hostIds: reload.map((item) => item.hostId) };
  const failed = rows.filter((item) => item.kind === "failed");
  if (failed.length) return { text: `Couldn't update the Multica plugin on ${names(failed)}. See Settings → Plugin version.`, action: failed.some((item) => item.canUpdate) ? "update" : null, hostIds: failed.filter((item) => item.canUpdate).map((item) => item.hostId) };
  const available = rows.filter((item) => item.kind === "available");
  if (available.length) return { text: `A Multica plugin update is available for ${names(available)}.`, action: "update", hostIds: available.map((item) => item.hostId) };
  return null;
}

// The hosts "Update all hosts" starts: every row that offers an update.
export const updatableHosts = (rows: readonly HostRow[]) => rows.filter((item) => item.canUpdate).map((item) => item.hostId);
