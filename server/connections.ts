// The host's connections, from the "connections" host setting, plus the default one.
import type { PluginServerContext } from "@getpaseo/plugin/server";
import { connectionsSettings, DEFAULT_CONNECTION_ID, isLocalConnection, LOCAL_CONNECTION_ID, type Connection } from "../shared/contracts.ts";
import { multicaInstalled } from "./cli.ts";
import { DEFAULT_CONNECTION, DEFAULT_LOCAL_CONNECTION } from "./connection.ts";
import { localPaseo } from "./paseo-api.ts";

export interface Connections {
  // `paseo` is the SDK handle of the request asking, when there is one: the default connection is
  // the local one only where this host's Paseo can serve it.
  list(paseo?: unknown): Promise<Connection[]>;
  // The connection an RPC names; null, missing or "default" is the default one.
  resolve(id: string | null | undefined, paseo?: unknown): Promise<Connection>;
  // The name the user gave the default connection, if any (the settings' Edit).
  defaultLabel?(): Promise<string | null>;
  // Called whenever the saved connections change.
  subscribe(listener: () => void): () => void;
}

// The default connection first, then the saved ones in their order. A saved one that reuses the
// default's id is left out.
export function withDefault(saved: Connection[], fallback: Connection = DEFAULT_CONNECTION): Connection[] {
  // With the default already local, a saved "Local (Paseo)" connection would show the same tickets.
  const rest = saved.filter((item) => item.id !== DEFAULT_CONNECTION_ID && !(isLocalConnection(fallback) && isLocalConnection(item)));
  return [fallback, ...rest];
}

export function findConnection(all: Connection[], id: string | null | undefined, fallback: Connection = DEFAULT_CONNECTION): Connection {
  if (!id || id === DEFAULT_CONNECTION_ID) return fallback;
  // A device that picked the saved "Local" connection keeps it while the default is the local one.
  if (id === LOCAL_CONNECTION_ID && isLocalConnection(fallback) && !all.some((item) => item.id === id)) return fallback;
  const found = all.find((item) => item.id === id);
  if (!found) throw new Error(`Connection "${id}" isn't set up on this host any more`);
  return found;
}

// The default connection: the multica CLI's login, or, on a host where the CLI or its config is
// missing and whose Paseo lets plugins read its workspaces, the local one, with no setup. A host
// that gains or loses Multica switches within MULTICA_CHECK_MS.
const MULTICA_CHECK_MS = 30_000;
let checked: { at: number; installed: boolean } | null = null;

export function defaultConnection(paseo?: unknown, installed: () => boolean = multicaInstalled, now = Date.now()): Connection {
  if (!checked || now - checked.at > MULTICA_CHECK_MS) checked = { at: now, installed: installed() };
  if (checked.installed) return DEFAULT_CONNECTION;
  // Without a request (the watchers), a host without Multica has nothing for them to poll either way.
  if (paseo !== undefined && !localPaseo(paseo)) return DEFAULT_CONNECTION;
  return DEFAULT_LOCAL_CONNECTION;
}

export function resetDefaultConnection(): void {
  checked = null;
}

export function connections(server: Pick<PluginServerContext, "registerSettings">): Connections {
  const settings = server.registerSettings(connectionsSettings);
  async function defaultLabel(): Promise<string | null> {
    const state = await settings.read().catch(() => null);
    return (state?.status === "ready" && state.values.defaultLabel) || null;
  }
  async function list(paseo?: unknown): Promise<Connection[]> {
    const state = await settings.read().catch(() => null);
    return withDefault(state?.status === "ready" ? state.values.connections : [], defaultConnection(paseo));
  }
  return {
    list,
    defaultLabel,
    async resolve(id, paseo) {
      if (!id || id === DEFAULT_CONNECTION_ID) return defaultConnection(paseo);
      return findConnection(await list(paseo), id, defaultConnection(paseo));
    },
    subscribe(listener) {
      return settings.subscribe(() => listener());
    },
  };
}
