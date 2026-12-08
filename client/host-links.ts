// Reaching this plugin on other Paseo hosts.
//
// Paseo evaluates the plugin's client bundle once per connected host that runs the plugin (and that
// this device approved), and gives each installation an `rpc` and `subscribe` bound to its own host.
// The SDK has no call for a plugin's RPCs on another host: `getPaseoClient(serverId)` covers
// workspaces, agents and the like, not plugin handlers. All installations run in one JavaScript
// realm, though, so each one registers its host-bound calls here, keyed by its daemon's server id
// (`paseo.hosts.list().self.serverId`, the same id `useHosts()` reports), and a screen rendered by
// one installation reaches the plugin on another host through that host's own installation.
//
// The registry lives on globalThis under a symbol, because each installation has its own copy of
// this module. Its shape is a protocol between plugin versions: only ever add optional fields.
// A host whose plugin is missing, disabled, not approved on this device, or older than the registry
// never registers, so it shows as unavailable. When an installation stops (reload, disable, host
// removed) it unregisters.
import type { PluginClientContext } from "@getpaseo/plugin/client";
import { useSyncExternalStore } from "react";
import { MIN_LINK_PROTOCOL } from "./host-selection";

// 1: the first registry. 2: RPC inputs carry `connection` (a host's several Multica instances).
export const LINK_PROTOCOL = 2;

type Transport = Pick<PluginClientContext, "rpc" | "subscribe">;

export interface HostLink extends Transport {
  protocol: number;
  serverId: string;
}

interface Registry {
  links: Map<string, HostLink>;
  listeners: Set<() => void>;
  version: number;
}

const KEY = Symbol.for("paseo-plugin-multica.host-links");

function registry(): Registry {
  const scope = globalThis as unknown as Record<symbol, Registry | undefined>;
  return (scope[KEY] ??= { links: new Map(), listeners: new Set(), version: 0 });
}

function changed() {
  const current = registry();
  current.version += 1;
  for (const listener of [...current.listeners]) listener();
}

export function getLink(serverId: string): HostLink | undefined {
  return registry().links.get(serverId);
}

export function linksVersion(): number {
  return registry().version;
}

export function subscribeLinks(listener: () => void): () => void {
  const current = registry();
  current.listeners.add(listener);
  return () => current.listeners.delete(listener);
}

// This installation: its own host-bound calls, and its host's id once known.
let own: Transport | null = null;
let ownLink: HostLink | null = null;

function register(serverId: string) {
  if (!own || ownLink) return;
  ownLink = { protocol: LINK_PROTOCOL, serverId, rpc: own.rpc, subscribe: own.subscribe };
  registry().links.set(serverId, ownLink);
  changed();
}

export function ownHostId(): string | null {
  return ownLink?.serverId ?? null;
}

// Called once from the client entry. Returns the cleanup.
export function registerInstallation(client: PluginClientContext): () => void {
  own = { rpc: client.rpc, subscribe: client.subscribe };
  let stopped = false;
  void client.paseo.hosts
    .list()
    .then((directory) => {
      if (!stopped) register(directory.self.serverId);
    })
    .catch((error: unknown) => console.warn("[multica] couldn't identify this host for cross-host navigation", error));
  return () => {
    stopped = true;
    if (ownLink && registry().links.get(ownLink.serverId) === ownLink) {
      registry().links.delete(ownLink.serverId);
      changed();
    }
    ownLink = null;
    own = null;
  };
}

// A screen knows its own host's id from its props. Registering it from there covers a daemon whose
// `hosts.list()` failed.
export function noteOwnHost(serverId: string) {
  register(serverId);
}

// The protocol a host registered with, or null when it hasn't registered.
export function linkProtocol(serverId: string): number | null {
  return getLink(serverId)?.protocol ?? null;
}

// The calls for a host, or null while the plugin isn't reachable there or is too old to use.
export function transportFor(serverId: string): Transport | null {
  const link = getLink(serverId);
  return link && link.protocol >= MIN_LINK_PROTOCOL ? link : null;
}

// This installation's host id, once known; re-renders when it becomes known.
export function useOwnHostId(): string | null {
  return useSyncExternalStore(subscribeLinks, ownHostId);
}
