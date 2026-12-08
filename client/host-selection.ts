// Which Paseo hosts the Multica navigation shows. Pure, so it can be tested without React.

export interface HostSelection {
  // Every usable host, including ones that connect later.
  all: boolean;
  // The chosen hosts when `all` is false, in the order they were added.
  hosts: string[];
}

export const ALL_HOSTS: HostSelection = { all: true, hosts: [] };

// Tap: only that host.
export function onlyHost(hostId: string): HostSelection {
  return { all: false, hosts: [hostId] };
}

// Long press: add the host to the selection, or take it out. Taking a host out of "All" leaves every
// other usable host. The last host can't be taken out.
export function toggleHost(selection: HostSelection, hostId: string, usable: readonly string[]): HostSelection {
  const current = selection.all ? [...usable] : [...selection.hosts];
  const next = current.includes(hostId) ? current.filter((id) => id !== hostId) : [...current, hostId];
  if (next.length === 0) return selection;
  return { all: false, hosts: next };
}

// The hosts to show, in button order. A chosen host that is unusable right now (offline, plugin
// missing) drops out until it is back; if nothing is left, the fallback (the Paseo-selected host).
export function resolveHosts(selection: HostSelection, usable: readonly string[], fallback: string): string[] {
  const picked = selection.all ? [...usable] : usable.filter((id) => selection.hosts.includes(id));
  return picked.length > 0 ? picked : [fallback];
}

export function isSelected(selection: HostSelection, hostId: string): boolean {
  return selection.all || selection.hosts.includes(hostId);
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
