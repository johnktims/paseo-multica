// The host's connections, from the "connections" host setting, plus the default one.
import type { PluginServerContext } from "@getpaseo/plugin/server";
import { connectionsSettings, DEFAULT_CONNECTION_ID, type Connection } from "../shared/contracts.ts";
import { DEFAULT_CONNECTION } from "./connection.ts";

export interface Connections {
  list(): Promise<Connection[]>;
  // The connection an RPC names; null, missing or "default" is the default one.
  resolve(id: string | null | undefined): Promise<Connection>;
  // Called whenever the saved connections change.
  subscribe(listener: () => void): () => void;
}

// The default connection first, then the saved ones in their order. A saved one that reuses the
// default's id is left out.
export function withDefault(saved: Connection[]): Connection[] {
  return [DEFAULT_CONNECTION, ...saved.filter((item) => item.id !== DEFAULT_CONNECTION_ID)];
}

export function findConnection(all: Connection[], id: string | null | undefined): Connection {
  if (!id || id === DEFAULT_CONNECTION_ID) return DEFAULT_CONNECTION;
  const found = all.find((item) => item.id === id);
  if (!found) throw new Error(`Multica connection "${id}" isn't set up on this host any more`);
  return found;
}

export function connections(server: Pick<PluginServerContext, "registerSettings">): Connections {
  const settings = server.registerSettings(connectionsSettings);
  async function list(): Promise<Connection[]> {
    const state = await settings.read().catch(() => null);
    return withDefault(state?.status === "ready" ? state.values.connections : []);
  }
  return {
    list,
    async resolve(id) {
      if (!id || id === DEFAULT_CONNECTION_ID) return DEFAULT_CONNECTION;
      return findConnection(await list(), id);
    },
    subscribe(listener) {
      return settings.subscribe(() => listener());
    },
  };
}
