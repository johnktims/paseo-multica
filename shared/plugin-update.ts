// Updating the plugin on every host from one place (issue #189): what each host's copy of the plugin
// says about itself, and the update it runs with Paseo's own updater. Each host updates itself, so
// these RPCs go to the host in question (client/plugin-update-data.ts asks every host). A host whose
// plugin predates them answers "Unknown plugin RPC": it can't be updated from here.
//
// Inputs take nothing that reaches a command line: the server runs fixed arguments only.
import { defineRpc } from "@getpaseo/plugin";
import { z } from "zod";

// Where Paseo installed the plugin from (`paseo plugin ls multica --json`, its `installation.identity.kind`).
export const installSource = z.enum(["git", "npm", "directory", "unknown"]);
export type InstallSource = z.infer<typeof installSource>;

// What `paseo plugin update multica --check` said: "update" (a newer commit or version), "current",
// "installed-newer" (ahead of the source's latest), "local" (a folder: nothing to pull) or "error".
export const checkOutcome = z.enum(["update", "current", "installed-newer", "local", "error"]);
export type CheckOutcome = z.infer<typeof checkOutcome>;

export const pluginVersion = z.object({
  // Whether this host can run Paseo's updater on itself; `reason` says why not.
  updatable: z.boolean(),
  reason: z.string().nullable(),
  installed: z
    .object({
      source: installSource,
      // A short commit (Git, or a folder that is a Git checkout) or a package version (npm).
      revision: z.string().nullable(),
      // ISO time: the commit's date, or when an npm package was installed (`dateKind`).
      date: z.string().nullable(),
      dateKind: z.enum(["commit", "installed"]).nullable(),
    })
    .nullable(),
  // A fingerprint of the client code this host serves. A page whose copy of the plugin for this host
  // was loaded with another one runs older screens (client/plugin-update-model.ts: "Reload to finish").
  clientCode: z.string().nullable(),
  // The last check, when one was asked for (cached on the host for CHECK_TTL_MS).
  check: z
    .object({
      outcome: checkOutcome,
      // The newer short commit or version, for "update".
      target: z.string().nullable(),
      error: z.string().nullable(),
      checkedAt: z.string(),
    })
    .nullable(),
  // The last update this host ran (from any device), read back from its plugin data after the reload.
  update: z
    .object({
      state: z.enum(["running", "updated", "current", "failed"]),
      startedAt: z.string(),
      finishedAt: z.string().nullable(),
      // Short commits or versions, before and after.
      from: z.string().nullable(),
      to: z.string().nullable(),
      error: z.string().nullable(),
      // Finished within RECENT_MS of the host's clock: the row still says "Updated".
      recent: z.boolean(),
    })
    .nullable(),
});
export type PluginVersion = z.infer<typeof pluginVersion>;

// The installed version, the client code's fingerprint and the last update. With `check`, also
// whether the plugin's source has something newer (cached; asked only by the settings and notices).
// `fresh` (Check again) asks the source again unless the last check is under FRESH_MIN_MS old.
export const pluginVersionRpc = defineRpc({
  name: "multica.plugin.version",
  input: z.object({ check: z.boolean().optional(), fresh: z.boolean().optional() }),
  output: pluginVersion,
});

// Starts `paseo plugin update multica --yes` on this host, detached: the update reloads the plugin,
// which ends this process, so the answer is the state at the start ("running"); the outcome is read
// back with pluginVersionRpc. A second call while one runs joins it.
export const pluginUpdateRpc = defineRpc({
  name: "multica.plugin.update",
  input: z.object({}),
  output: pluginVersion,
});

export const CHECK_TTL_MS = 10 * 60_000;
export const FRESH_MIN_MS = 15_000;
export const RECENT_MS = 15 * 60_000;
// The command a host on an older plugin is updated with, once, by hand.
export const MANUAL_UPDATE_COMMAND = "paseo plugin update multica";
