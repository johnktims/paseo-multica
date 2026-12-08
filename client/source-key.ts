// Sources and their keys, without React: see source.tsx.
import { DEFAULT_CONNECTION_ID } from "../shared/contracts.ts";

export interface Source {
  hostId: string;
  // One of the host's Multica connections; null is the default one (the CLI's own login).
  connection: string | null;
}

export function sourceKey(source: Source): string {
  return source.connection && source.connection !== DEFAULT_CONNECTION_ID ? `${source.hostId}/${source.connection}` : source.hostId;
}

// Screen params that name a source, for openScreen: `host`, and `connection` unless the default.
export function sourceParams(item: Source): { host: string; connection?: string } {
  const { hostId, connection } = sourceOf(item);
  return connection ? { host: hostId, connection } : { host: hostId };
}

// The source a sourceKey names (the last ticket stores its source as a key).
export function parseSourceKey(key: string): Source {
  const slash = key.indexOf("/");
  return slash === -1 ? { hostId: key, connection: null } : { hostId: key.slice(0, slash), connection: key.slice(slash + 1) };
}

// The source part of anything that carries one (a ticket ref, a merged row).
export function sourceOf(item: Source): Source {
  return { hostId: item.hostId, connection: item.connection && item.connection !== DEFAULT_CONNECTION_ID ? item.connection : null };
}

// The source of a screen that shows one record (a ticket, a PR), from its params. `host` and
// `connection` name it; a missing host is the screen's own host (pushes and older links), and a
// missing connection is that host's default one. Never the connection the device last picked: a
// push or link names one record on one instance, and replies must go back through that instance.
export function recordSource(params: { host?: string; connection?: string }, screenHost: string): Source {
  return sourceOf({ hostId: params.host || screenHost, connection: params.connection || null });
}
