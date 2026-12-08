// Which Multica instance a request is for. A host can have several connections (a CLI profile
// and/or a workspace id, see the "connections" host setting); the default one is the CLI's own
// login and default workspace. Every RPC runs inside its connection (index.server.ts), so the CLI
// calls and API requests made while handling it pick up the right profile and workspace.
import { AsyncLocalStorage } from "node:async_hooks";
import { DEFAULT_CONNECTION_ID, type Connection } from "../shared/contracts.ts";

export const DEFAULT_CONNECTION: Connection = { id: DEFAULT_CONNECTION_ID, label: "Default", profile: null, workspaceId: null };

const store = new AsyncLocalStorage<Connection>();

export function currentConnection(): Connection {
  return store.getStore() ?? DEFAULT_CONNECTION;
}

export function withConnection<T>(connection: Connection, run: () => T): T {
  return store.run(connection, run);
}

// The CLI's global flags for a connection; nothing for the default one.
export function connectionArgs(connection: Connection = currentConnection()): string[] {
  return [...(connection.profile ? ["--profile", connection.profile] : []), ...(connection.workspaceId ? ["--workspace-id", connection.workspaceId] : [])];
}

// Identifies what a connection points at, so editing one never reuses the old instance's caches.
export function connectionKey(connection: Connection = currentConnection()): string {
  return [connection.id, connection.profile ?? "", connection.workspaceId ?? ""].join("|");
}

// A value kept per connection (a cache, an in-flight request), so one instance never answers for
// another.
export function perConnection<T>(): { get(): T | undefined; set(value: T): void; clear(): void } {
  const values = new Map<string, T>();
  return {
    get: () => values.get(connectionKey()),
    set: (value) => void values.set(connectionKey(), value),
    clear: () => void values.delete(connectionKey()),
  };
}
