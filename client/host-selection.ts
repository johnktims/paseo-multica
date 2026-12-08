// Which Paseo hosts the Multica navigation shows. Pure, so it can be tested without React.
//
// Each host button is a toggle. The device remembers the hosts turned OFF, so a host that is added
// later is on. At least one usable host always stays on.

// What older builds saved: "All", or the chosen hosts. Only read, to carry the choice over.
export interface LegacyHostSelection {
  all: boolean;
  hosts: string[];
}

// The hosts turned off, from what is saved: the new list when there is one, else the old selection
// carried over ("All" turns nothing off; a list turns off every other known host).
export function hostsOff(saved: readonly string[] | null, legacy: LegacyHostSelection, known: readonly string[]): string[] {
  if (saved) return [...saved];
  return legacy.all ? [] : known.filter((id) => !legacy.hosts.includes(id));
}

// Tap: turn a host on or off. Null when that would leave no usable host on (the caller says so).
export function toggleHost(off: readonly string[], hostId: string, usable: readonly string[]): string[] | null {
  if (off.includes(hostId)) return off.filter((id) => id !== hostId);
  const staysOn = usable.filter((id) => id !== hostId && !off.includes(id));
  return staysOn.length === 0 ? null : [...off, hostId];
}

// Long press: show only that host; when it already is the only one on, turn them all on again.
export function onlyHost(off: readonly string[], hostId: string, known: readonly string[], usable: readonly string[]): string[] {
  const on = usable.filter((id) => !off.includes(id));
  if (on.length === 1 && on[0] === hostId) return [];
  return known.filter((id) => id !== hostId);
}

// The hosts to show, in button order: usable and not turned off. An off host keeps its remembered
// state while it is unusable. If nothing is left, the fallback (the Paseo-selected host).
export function resolveHosts(off: readonly string[], usable: readonly string[], fallback: string): string[] {
  const picked = usable.filter((id) => !off.includes(id));
  return picked.length > 0 ? picked : [fallback];
}

// The board, projects and agents show one host at a time: the remembered one while it is among the
// shown hosts, else the first.
export function boardHost(shown: readonly string[], remembered: string | null): string {
  return remembered && shown.includes(remembered) ? remembered : shown[0];
}

export type HostStatus = "idle" | "connecting" | "online" | "offline" | "error";

export interface HostButton {
  id: string;
  label: string;
  usable: boolean;
  // Why a button is disabled, shown when it is pressed.
  reason: string | null;
  dot: "ok" | "connecting" | "offline" | "unavailable";
}

// The cross-host link protocol this build needs (see host-links.ts). Protocol 2 added connections:
// an older host's server drops the connection from an RPC's input and answers from its default
// Multica instead, so such a host is shown as unavailable rather than used.
export const MIN_LINK_PROTOCOL = 2;

// One button per host Paseo knows. A host is usable when it is online and its Multica plugin has
// registered on this device (see host-links.ts) with a protocol this build can use; the host the
// screen runs on always is. `link` gives the registered protocol, or null.
export function hostButtons(
  hosts: readonly { serverId: string; label: string; status: HostStatus }[],
  link: (serverId: string) => number | null,
  screenHost: string,
): HostButton[] {
  return hosts.map((host) => {
    const own = host.serverId === screenHost;
    const protocol = link(host.serverId);
    if (!own && host.status === "online" && protocol !== null && protocol < MIN_LINK_PROTOCOL) {
      return {
        id: host.serverId,
        label: host.label,
        usable: false,
        reason: `${host.label} runs an older multica plugin that can't keep connections apart. Update the plugin on ${host.label} to use it from here.`,
        dot: "unavailable",
      };
    }
    if (own || (host.status === "online" && protocol !== null)) {
      return { id: host.serverId, label: host.label, usable: true, reason: null, dot: "ok" };
    }
    if (host.status === "connecting" || host.status === "idle") {
      return { id: host.serverId, label: host.label, usable: false, reason: `${host.label} is connecting.`, dot: "connecting" };
    }
    if (host.status !== "online") {
      return { id: host.serverId, label: host.label, usable: false, reason: `${host.label} is offline.`, dot: "offline" };
    }
    return {
      id: host.serverId,
      label: host.label,
      usable: false,
      reason: `Multica isn't available on ${host.label} from this device. In Paseo's Settings → Plugins for ${host.label}, check that multica is installed, enabled and up to date, and choose "Allow on this device" if it shows as blocked.`,
      dot: "unavailable",
    };
  });
}

// An item and the source (host and connection; null is the host's default one) it came from.
export interface Tagged<T> {
  hostId: string;
  connection: string | null;
  item: T;
}

// Several hosts' lists as one, newest first. Ties keep host order, then each list's own order.
export function mergeNewestFirst<T>(lists: readonly { hostId: string; connection?: string | null; items: readonly T[] }[], at: (item: T) => string | null | undefined): Tagged<T>[] {
  const tagged = lists.flatMap((list, hostIndex) => list.items.map((item, index) => ({ hostId: list.hostId, connection: list.connection ?? null, item, hostIndex, index })));
  tagged.sort((a, b) => (at(b.item) ?? "").localeCompare(at(a.item) ?? "") || a.hostIndex - b.hostIndex || a.index - b.index);
  return tagged.map(({ hostId, connection, item }) => ({ hostId, connection, item }));
}

export interface ConnectionChoice {
  id: string;
  label: string;
}

// The connection a host shows: the device's choice while the host still has it (or while its list
// isn't known yet), else the default one (null).
export function pickConnection(chosen: string | undefined, available: readonly ConnectionChoice[] | null): string | null {
  if (!chosen || chosen === "default") return null;
  if (available && !available.some((item) => item.id === chosen)) return null;
  return chosen;
}

// Button order: hosts you can use first, then those on their way (connecting), then hosts that are
// reachable but have no usable plugin, then offline ones. Paseo's own order is kept within a group.
const DOT_RANK: Record<HostButton["dot"], number> = { ok: 0, connecting: 1, unavailable: 2, offline: 3 };

export function sortHostButtons(buttons: readonly HostButton[]): HostButton[] {
  return buttons
    .map((button, index) => ({ button, index }))
    .sort((a, b) => DOT_RANK[a.button.dot] - DOT_RANK[b.button.dot] || a.index - b.index)
    .map((entry) => entry.button);
}
