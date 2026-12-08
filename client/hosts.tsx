// The hosts the Multica navigation shows on this device: every Paseo host as a button (usable when
// its Multica plugin is reachable), the device's selection, and the Paseo-selected host as the
// fallback when the host buttons are turned off or nothing chosen is usable.
import { useHosts as usePaseoHosts, useSettings } from "@getpaseo/plugin/client";
import { useQueries, useQueryClient } from "@tanstack/react-query";
import { createContext, useContext, useEffect, useMemo, useSyncExternalStore, type ReactNode } from "react";
import { useConnectionEdits } from "./connection-edits";
import { connectionsRpc, DEFAULT_CONNECTION_ID, navSettings } from "../shared/contracts";
import { linkProtocol, linksVersion, subscribeLinks, transportFor } from "./host-links";
import { boardHost, hostButtons, onlyHost, resolveHosts, sortHostButtons, toggleHost, ALL_HOSTS, type HostButton, type HostSelection } from "./host-selection";
import { pickConnection, type ConnectionChoice } from "./host-selection";
import { callOn, keyFor, type Source } from "./source";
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
  // Each shown host's connections (the default first), once known.
  connections(hostId: string): ConnectionChoice[];
  // The source a host shows: the host and its chosen connection.
  sourceFor(hostId: string): Source;
  setConnection(hostId: string, connectionId: string): void;
  // The host's name, with the connection's when it isn't the default one.
  label(hostId: string): string;
  // Just the host's name.
  hostName(hostId: string): string;
  tap(hostId: string): void;
  longPress(hostId: string): void;
  tapAll(): void;
  setBoardHost(hostId: string): void;
}

const HostsContext = createContext<ShownHosts | null>(null);

function useLinksVersion() {
  return useSyncExternalStore(subscribeLinks, linksVersion);
}

export function HostsProvider({ screenHost, pin, children }: { screenHost: string; pin?: Source; children: ReactNode }) {
  const paseoHosts = usePaseoHosts();
  const links = useLinksVersion();
  const nav = useSettings(navSettings);
  const { settings } = useViewSettings();
  const showButtons = nav.status === "ready" ? nav.values.showHostButtons : true;
  // Every usable host's connections, from its own copy of the plugin (cheap: a settings read).
  const linkedIds = paseoHosts.map((host) => host.serverId).filter((id) => transportFor(id) !== null);
  if (!linkedIds.includes(screenHost) && transportFor(screenHost)) linkedIds.unshift(screenHost);
  const lists = useQueries({
    queries: linkedIds.map((hostId) => {
      const base: Source = { hostId, connection: null };
      return { queryKey: keyFor(base, "connections"), queryFn: () => callOn(base, connectionsRpc, {}), staleTime: 60_000 };
    }),
  });
  const listsKey = lists.map((list) => list.dataUpdatedAt).join(",");
  // A connection added or removed in the settings: refetch every host's list now.
  const queryClient = useQueryClient();
  const edited = useConnectionEdits();
  useEffect(() => {
    if (edited > 0) void queryClient.invalidateQueries({ predicate: (query) => query.queryKey[0] === "multica" && query.queryKey[2] === "connections" });
  }, [edited]);
  const value = useMemo<ShownHosts>(() => {
    const listOf = new Map(linkedIds.map((hostId, index) => [hostId, lists[index]?.data ?? null]));
    const sourceFor = (hostId: string): Source =>
      pin && pin.hostId === hostId ? pin : { hostId, connection: pickConnection(settings.connections[hostId], listOf.get(hostId) ?? null) };
    const known = paseoHosts.some((host) => host.serverId === screenHost) ? paseoHosts : [{ serverId: screenHost, label: "This host", status: "online" as const }, ...paseoHosts];
    const buttons = sortHostButtons(hostButtons(known, linkProtocol, screenHost));
    const usable = buttons.filter((button) => button.usable).map((button) => button.id);
    const selection = settings.hostSelection;
    const ids = pin ? [pin.hostId] : showButtons ? resolveHosts(selection, usable, screenHost) : [screenHost];
    const labels = new Map(known.map((host) => [host.serverId, host.label]));
    const connectionLabel = (hostId: string) => {
      const chosen = sourceFor(hostId).connection;
      return chosen ? (listOf.get(hostId)?.find((item) => item.id === chosen)?.label ?? chosen) : null;
    };
    const save = (next: HostSelection) => updateViewSettings((current) => ({ ...current, hostSelection: next }));
    return {
      screenHost,
      buttons,
      showButtons,
      selection,
      shown: ids.map(sourceFor),
      board: sourceFor(boardHost(ids, settings.boardHost)),
      multi: ids.length > 1,
      connections: (hostId) => listOf.get(hostId) ?? [],
      sourceFor,
      setConnection: (hostId, connectionId) =>
        updateViewSettings((current) => ({ ...current, connections: { ...current.connections, [hostId]: connectionId === DEFAULT_CONNECTION_ID ? "" : connectionId } })),
      hostName: (hostId) => labels.get(hostId) ?? hostId,
      label: (hostId) => {
        const host = labels.get(hostId) ?? hostId;
        const connection = connectionLabel(hostId);
        return connection ? `${host} · ${connection}` : host;
      },
      tap: (hostId) => save(onlyHost(hostId)),
      longPress: (hostId) => save(toggleHost(selection, hostId, usable)),
      tapAll: () => save(ALL_HOSTS),
      setBoardHost: (hostId) => updateViewSettings((current) => ({ ...current, boardHost: hostId })),
    };
  }, [paseoHosts, links, screenHost, pin?.hostId, pin?.connection, showButtons, settings.hostSelection, settings.boardHost, settings.connections, listsKey]);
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
