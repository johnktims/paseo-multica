// "The connections setting changed": from the settings screen to every open navigation. They can
// run in different installations of the plugin (one per host, each with its own copy of this
// module), so the signal lives on globalThis like the host-link registry. Navigations then refetch
// the hosts' connection lists instead of waiting out their cache, so a removed connection stops
// being offered (and used) at once.
import { useSyncExternalStore } from "react";

interface Edits {
  version: number;
  listeners: Set<() => void>;
}

const KEY = Symbol.for("paseo-plugin-multica.connection-edits");

function edits(): Edits {
  const scope = globalThis as unknown as Record<symbol, Edits | undefined>;
  return (scope[KEY] ??= { version: 0, listeners: new Set() });
}

export function connectionsEdited(): void {
  const current = edits();
  current.version += 1;
  for (const listener of [...current.listeners]) listener();
}

function subscribe(listener: () => void) {
  const current = edits();
  current.listeners.add(listener);
  return () => current.listeners.delete(listener);
}

export function useConnectionEdits(): number {
  return useSyncExternalStore(subscribe, () => edits().version);
}
