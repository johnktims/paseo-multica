// The hosts the Multica navigation shows on this device: every Paseo host as a button (usable when
// its Multica plugin is reachable), the device's selection, and the Paseo-selected host as the
// fallback when the host buttons are turned off or nothing chosen is usable.
import type { PluginTheme } from "@getpaseo/plugin";
import { useHosts as usePaseoHosts, useSettings } from "@getpaseo/plugin/client";
import { useQueries, useQueryClient } from "@tanstack/react-query";
import { createContext, useContext, useEffect, useMemo, useRef, useState, useSyncExternalStore, type ReactNode } from "react";
import { callFailures, CONNECTING_GRACE_MS, failuresVersion, subscribeFailures, unreachableHosts } from "./host-down";
import { useConnectionEdits } from "./connection-edits";
import { connectionsRpc, DEFAULT_CONNECTION_ID, navSettings } from "../shared/contracts";
import { linkProtocol, linksVersion, subscribeLinks, transportFor } from "./host-links";
import { boardHost, hostButtons, hostsOff, resolveHosts, sortHostButtons, toggleHost, type HostButton } from "./host-selection";
import { pickConnection, type ConnectionChoice } from "./host-selection";
import { hostColors, type HostColorKey } from "./host-color";
import { paletteOf } from "./palette";
import { callOn, keyFor, parseSourceKey, sourceKey, type Source } from "./source";
import { updateViewSettings, useViewSettings } from "./view-prefs";

export interface ShownHosts {
  // The host the screen (or sidebar view) runs on.
  screenHost: string;
  buttons: HostButton[];
  // The host row: on in the settings and more than one Paseo host.
  showButtons: boolean;
  // Whether a host is turned on (an unusable one keeps its remembered state).
  isOn(hostId: string): boolean;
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
  // The host's colour from the theme (client/host-color.ts), for its button, tags and headings.
  tint(hostId: string, theme: PluginTheme): string;
  tintKey(hostId: string): HostColorKey;
  // Just the host's name.
  hostName(hostId: string): string;
  // Turns a host on or off; false (and nothing changes) when it is the last one on; the chip then shakes.
  toggle(hostId: string): boolean;
  setBoardHost(hostId: string): void;
  // Hosts on show that can't be reached now (client/host-down.ts): their last rows stay, dimmed.
  down: string[];
  isStale(hostId: string): boolean;
  // Whether anything came from the host this session (it was usable at some point).
  seen(hostId: string): boolean;
  // Paseo's host picker moved a screen to this host: turn it on (keeping the others) and show its
  // board.
  focus(hostId: string): void;
}

const NO_OVERRIDES: Record<string, string> = {};
const HostsContext = createContext<ShownHosts | null>(null);

// Hosts that were usable at some point this session, across screens.
const seenHosts = new Set<string>();

function useLinksVersion() {
  return useSyncExternalStore(subscribeLinks, linksVersion);
}

export function HostsProvider({ screenHost, pin, children }: { screenHost: string; pin?: Source; children: ReactNode }) {
  const paseoHosts = usePaseoHosts();
  const links = useLinksVersion();
  const nav = useSettings(navSettings);
  const { settings } = useViewSettings();
  const settingOn = nav.status === "ready" ? nav.values.showHostButtons : true;
  const overrides = nav.status === "ready" ? nav.values.hostColors : NO_OVERRIDES;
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
  const failures = useSyncExternalStore(subscribeFailures, failuresVersion);
  const notOkSince = useRef(new Map<string, number>()).current;
  const okSince = useRef(new Map<string, number>()).current;
  const [tick, setTick] = useState(0);
  const value = useMemo<ShownHosts>(() => {
    const listOf = new Map(linkedIds.map((hostId, index) => [hostId, lists[index]?.data ?? null]));
    const sourceFor = (hostId: string): Source =>
      pin && pin.hostId === hostId ? pin : { hostId, connection: pickConnection(settings.connections[hostId], listOf.get(hostId) ?? null) };
    const known = paseoHosts.some((host) => host.serverId === screenHost) ? paseoHosts : [{ serverId: screenHost, label: "This host", status: "online" as const }, ...paseoHosts];
    const buttons = sortHostButtons(hostButtons(known, linkProtocol, screenHost));
    const usable = buttons.filter((button) => button.usable).map((button) => button.id);
    const knownIds = buttons.map((button) => button.id);
    const showButtons = settingOn && buttons.length > 1;
    const off = hostsOff(settings.hostsOff, settings.hostSelection, knownIds);
    const now = Date.now();
    // The screen's host always shows as usable (its screen is up), but its daemon can still be gone.
    const screenStatus = known.find((host) => host.serverId === screenHost)?.status ?? "online";
    const health = buttons.map((button) =>
      button.id !== screenHost || screenStatus === "online" ? button : { ...button, dot: screenStatus === "connecting" || screenStatus === "idle" ? ("connecting" as const) : ("offline" as const) },
    );
    for (const button of health) {
      if (button.dot === "ok") {
        seenHosts.add(button.id);
        notOkSince.delete(button.id);
        if (!okSince.has(button.id)) okSince.set(button.id, now);
      } else {
        okSince.delete(button.id);
        if (!notOkSince.has(button.id)) notOkSince.set(button.id, now);
      }
    }
    // With the host row off only the screen's host shows, so nothing else can be down.
    const down = settingOn && !pin ? unreachableHosts({ buttons: health, off, seen: seenHosts, notOkSince, okSince, failedAt: callFailures(), now }) : [];
    // An unreachable host stays on show, so its last rows stay (dimmed) rather than vanish.
    const ids = pin ? [pin.hostId] : settingOn ? resolveHosts(off, buttons.filter((button) => button.usable || down.includes(button.id)).map((button) => button.id), screenHost) : [screenHost];
    const saveOff = (change: (current: string[]) => string[]) =>
      updateViewSettings((current) => ({ ...current, hostsOff: change(hostsOff(current.hostsOff, current.hostSelection, knownIds)) }));
    const labels = new Map(known.map((host) => [host.serverId, host.label]));
    const connectionLabel = (hostId: string) => {
      const chosen = sourceFor(hostId).connection;
      return chosen ? (listOf.get(hostId)?.find((item) => item.id === chosen)?.label ?? chosen) : null;
    };
    const colors = hostColors(buttons.map((button) => button.id), overrides);
    return {
      screenHost,
      buttons,
      showButtons,
      isOn: (hostId) => !off.includes(hostId),
      shown: ids.map(sourceFor),
      board: sourceFor(boardHost(ids, settings.boardHost)),
      multi: ids.length > 1,
      connections: (hostId) => listOf.get(hostId) ?? [],
      sourceFor,
      setConnection: (hostId, connectionId) =>
        updateViewSettings((current) => ({ ...current, connections: { ...current.connections, [hostId]: connectionId === DEFAULT_CONNECTION_ID ? "" : connectionId } })),
      tintKey: (hostId) => colors.get(hostId) ?? "accent",
      tint: (hostId, theme) => paletteOf(theme).host[colors.get(hostId) ?? "accent"],
      hostName: (hostId) => labels.get(hostId) ?? hostId,
      label: (hostId) => {
        const host = labels.get(hostId) ?? hostId;
        const connection = connectionLabel(hostId);
        return connection ? `${host} · ${connection}` : host;
      },
      toggle: (hostId) => {
        if (toggleHost(off, hostId, usable) === null) return false;
        saveOff((current) => toggleHost(current, hostId, usable) ?? current);
        return true;
      },
      down,
      isStale: (hostId) => down.includes(hostId),
      seen: (hostId) => seenHosts.has(hostId),
      setBoardHost: (hostId) => updateViewSettings((current) => ({ ...current, boardHost: hostId })),
      focus: (hostId) =>
        updateViewSettings((current) => {
          const currentOff = hostsOff(current.hostsOff, current.hostSelection, knownIds);
          if (current.boardHost === hostId && !currentOff.includes(hostId)) return current;
          return { ...current, boardHost: hostId, hostsOff: currentOff.filter((id) => id !== hostId) };
        }),
    };
  }, [paseoHosts, links, screenHost, pin?.hostId, pin?.connection, settingOn, overrides, settings.hostSelection, settings.hostsOff, settings.boardHost, settings.connections, listsKey, failures, tick]);
  // A host still connecting is re-checked once its grace runs out.
  const connecting = value.buttons.some((button) => button.dot === "connecting" && !value.down.includes(button.id));
  useEffect(() => {
    if (!connecting) return;
    const timer = setTimeout(() => setTick((n) => n + 1), CONNECTING_GRACE_MS / 2);
    return () => clearTimeout(timer);
  }, [connecting, tick]);
  // A host that comes back: refetch what it showed, without a reload.
  const downKey = value.down.join(",");
  const wasDown = useRef<string[]>([]);
  useEffect(() => {
    const back = wasDown.current.filter((id) => !value.down.includes(id));
    wasDown.current = value.down;
    // While a host is down its calls fail at once; retrying them only holds a list in "loading".
    for (const hostId of value.down) queryClient.setQueryDefaults(["multica", sourceKey(value.sourceFor(hostId))], { retry: false });
    for (const hostId of back) queryClient.setQueryDefaults(["multica", sourceKey(value.sourceFor(hostId))], {});
    for (const hostId of back) {
      void queryClient.invalidateQueries({ predicate: (query) => query.queryKey[0] === "multica" && typeof query.queryKey[1] === "string" && parseSourceKey(query.queryKey[1]).hostId === hostId });
    }
  }, [downKey]);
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
