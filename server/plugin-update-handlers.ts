// The RPCs of issue #189 (shared/plugin-update.ts) over this process's updater (server/plugin-update.ts).
import type { PluginServerContext } from "@getpaseo/plugin/server";
import { pluginUpdateRpc, pluginVersionRpc } from "../shared/plugin-update.ts";
import { createUpdater, defaultDeps } from "./plugin-update.ts";

type Paseo = Parameters<Parameters<PluginServerContext["handle"]>[1]>[1]["paseo"];

export function registerPluginUpdate(server: Pick<PluginServerContext, "handle">) {
  let paseo: Paseo | null = null;
  // The daemon's own server id, through the SDK the handler was given.
  const serverId = async () => (paseo ? ((await paseo.hosts.list()).self.serverId ?? null) : null);
  let updater: ReturnType<typeof createUpdater> | null = null;
  const get = (context: { paseo: Paseo }) => {
    paseo ??= context.paseo;
    return (updater ??= createUpdater(defaultDeps(serverId)));
  };
  server.handle(pluginVersionRpc, (input, context) => get(context).version(input));
  server.handle(pluginUpdateRpc, (_input, context) => get(context).apply());
}
