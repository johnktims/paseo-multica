// The hosts the Multica navigation shows on this device: every Paseo host as a button (usable when
// its Multica plugin is reachable), the device's selection, and the Paseo-selected host as the
// fallback when the host buttons are turned off or nothing chosen is usable.
import { useHosts as usePaseoHosts, useSettings } from "@getpaseo/plugin/client";
import { createContext, useContext, useMemo, useSyncExternalStore, type ReactNode } from "react";
import { navSettings } from "../shared/contracts";
import { getLink, linksVersion, subscribeLinks } from "./host-links";
import { boardHost, hostButtons, onlyHost, resolveHosts, toggleHost, ALL_HOSTS, type HostButton, type HostSelection } from "./host-selection";
import type { Source } from "./source";
import { updateViewSettings, useViewSettings } from "./view-prefs";

export interface ShownHosts {
  // The host the screen (or sidebar view) runs on.
  screenHost: string;
  buttons: HostButton[];
  showButtons: boolean;
  selection: HostSelection;
  // The hosts on show, in button order.
  shown: Source[];
  // The one host the board, projects and agents show.
  board: Source;
  multi: boolean;
  label(hostId: string): string;
  tap(hostId: string): void;
  longPress(hostId: string): void;
  tapAll(): void;
  setBoardHost(hostId: string): void;
}

const HostsContext = createContext<ShownHosts | null>(null);

function useLinksVersion() {
  return useSyncExternalStore(subscribeLinks, linksVersion);
}

export function HostsProvider({ screenHost, children }: { screenHost: string; children: ReactNode }) {
  const paseoHosts = usePaseoHosts();
  const links = useLinksVersion();
  const nav = useSettings(navSettings);
  const { settings } = useViewSettings();
  const showButtons = nav.status === "ready" ? nav.values.showHostButtons : true;
  const value = useMemo<ShownHosts>(() => {
    const known = paseoHosts.some((host) => host.serverId === screenHost) ? paseoHosts : [{ serverId: screenHost, label: "This host", status: "online" as const }, ...paseoHosts];
    const buttons = hostButtons(known, (id) => getLink(id) !== undefined, screenHost);
    const usable = buttons.filter((button) => button.usable).map((button) => button.id);
    const selection = settings.hostSelection;
    const ids = showButtons ? resolveHosts(selection, usable, screenHost) : [screenHost];
    const labels = new Map(known.map((host) => [host.serverId, host.label]));
    const save = (next: HostSelection) => updateViewSettings((current) => ({ ...current, hostSelection: next }));
    return {
      screenHost,
      buttons,
      showButtons,
      selection,
      shown: ids.map((hostId) => ({ hostId })),
      board: { hostId: boardHost(ids, settings.boardHost) },
      multi: ids.length > 1,
      label: (hostId) => labels.get(hostId) ?? hostId,
      tap: (hostId) => save(onlyHost(hostId)),
      longPress: (hostId) => save(toggleHost(selection, hostId, usable)),
      tapAll: () => save(ALL_HOSTS),
      setBoardHost: (hostId) => updateViewSettings((current) => ({ ...current, boardHost: hostId })),
    };
  }, [paseoHosts, links, screenHost, showButtons, settings.hostSelection, settings.boardHost]);
  return <HostsContext.Provider value={value}>{children}</HostsContext.Provider>;
}

// Re-provides hosts captured elsewhere (a phone sheet renders outside this tree; see modal.tsx).
export function ShownHostsProvider({ value, children }: { value: ShownHosts | null; children: ReactNode }) {
  return value ? <HostsContext.Provider value={value}>{children}</HostsContext.Provider> : <>{children}</>;
}

export function useShownHosts(): ShownHosts {
  const value = useContext(HostsContext);
  if (!value) throw new Error("Multica component rendered outside a HostsProvider");
  return value;
}

// For components that may render outside the navigation (none should, but a tag is optional).
export function useOptionalShownHosts(): ShownHosts | null {
  return useContext(HostsContext);
}
