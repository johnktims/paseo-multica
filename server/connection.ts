// Which Multica instance a request is for. A host can have several connections (a CLI profile
// and/or a workspace id, see the "connections" host setting); the default one is the CLI's own
// login and default workspace. Every RPC runs inside its connection (index.server.ts), so the CLI
// calls and API requests made while handling it pick up the right profile and workspace.
import { AsyncLocalStorage } from "node:async_hooks";
import { DEFAULT_CONNECTION_ID, type Connection } from "../shared/contracts.ts";

// The real-mode dev harness pins the default for CLI calls, HTTP and the event stream together.
export const DEFAULT_CONNECTION: Connection = {
  id: DEFAULT_CONNECTION_ID, label: "Default", profile: null, workspaceId: process.env.PASEO_MULTICA_WORKSPACE_ID || null,
};
// The default connection on a host without Multica: the host's own Paseo (issue #89).
export const DEFAULT_LOCAL_CONNECTION: Connection = { id: DEFAULT_CONNECTION_ID, label: "Local", profile: null, workspaceId: null, type: "paseo" };

const store = new AsyncLocalStorage<Connection>();

export function currentConnection(): Connection {
  return store.getStore() ?? DEFAULT_CONNECTION;
}

export function withConnection<T>(connection: Connection, run: () => T): T {
  return store.run(connection, run);
}

// The CLI's global flags for a connection; nothing for the default one. A local (Paseo) connection
// never runs the CLI: without this, a stray call would quietly read the default login's Multica.
export function connectionArgs(connection: Connection = currentConnection()): string[] {
  if (connection.type === "paseo") throw new Error("A local (Paseo) connection doesn't use the multica CLI");
  return [...(connection.profile ? ["--profile", connection.profile] : []), ...(connection.workspaceId ? ["--workspace-id", connection.workspaceId] : [])];
}

// Identifies what a connection points at, so editing one never reuses the old instance's caches.
export function connectionKey(connection: Connection = currentConnection()): string {
  return [connection.id, connection.profile ?? "", connection.workspaceId ?? "", ...(connection.type === "paseo" ? ["paseo"] : [])].join("|");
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

// A failure logged once per connection until its message changes or it recovers. With one shared
// flag, a failing connection and a healthy one would flip it on every poll and log every time.
export function logOnce(what: string, log: (line: string) => void = (line) => console.error(line)): { fail(message: string): void; ok(): void } {
  const last = new Map<string, string>();
  return {
    fail(message) {
      const connection = currentConnection();
      const key = connectionKey(connection);
      if (last.get(key) === message) return;
      last.set(key, message);
      const which = connection.id === DEFAULT_CONNECTION.id ? "" : ` (${connection.label})`;
      log(`[multica] ${what}${which}: ${message}`);
    },
    ok() {
      last.delete(connectionKey());
    },
  };
}
