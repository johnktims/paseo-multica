// Every Paseo host's copy of the plugin, its version and update (issue #189), for Settings → Plugin
// version and the quiet notices. Each host is asked through its own installation (host-links.ts);
// one that isn't linked, is offline or predates the RPCs gets a row that says so
// (client/plugin-update-model.ts).
//
// What this page asked for lives on globalThis, beside the host links: updating the host whose
// copy renders the page replaces that copy (Paseo swaps in the new client code), and the new one
// must still know it was asked, for that host and the others it started. Its shape is a protocol
// between plugin versions: only ever add optional fields.
import { useHosts } from "@getpaseo/plugin/client";
import { useQueries, useQueryClient } from "@tanstack/react-query";
import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { DevSettings } from "react-native";
import { CHECK_TTL_MS, pluginUpdateRpc, pluginVersionRpc, type PluginVersion } from "../shared/plugin-update";
import { getLink, linksVersion, subscribeLinks, transportFor } from "./host-links";
import { hostRow, unknownRpc, MANUAL_TEXT, type HostRow } from "./plugin-update-model";

interface UpdateStore {
  // Host id → when this page asked it to update (this device's clock), until an answer shows the run finished.
  pending: Map<string, number>;
  // Host id → why the update call itself was refused.
  applyErrors: Map<string, string>;
  // Host id → since when the host has served other client code than this page runs for it.
  mismatch: Map<string, number>;
  listeners: Set<() => void>;
  version: number;
}

const KEY = Symbol.for("paseo-plugin-multica.plugin-updates");

function store(): UpdateStore {
  const scope = globalThis as unknown as Record<symbol, UpdateStore | undefined>;
  return (scope[KEY] ??= { pending: new Map(), applyErrors: new Map(), mismatch: new Map(), listeners: new Set(), version: 0 });
}

function changed() {
  const current = store();
  current.version += 1;
  for (const listener of [...current.listeners]) listener();
}

const subscribeStore = (listener: () => void) => {
  const current = store();
  current.listeners.add(listener);
  return () => current.listeners.delete(listener);
};
const storeVersion = () => store().version;

// While an update runs or the page waits on one, each host's answer is asked again this often.
const POLL_MS = 1500;

const versionKey = (hostId: string, check: boolean) => ["multica-plugin-version", hostId, check] as const;

export interface HostVersions {
  rows: HostRow[];
  // Starts the update on these hosts at once; each row reports its own outcome. A host already
  // updating is left to finish (a second tap joins it).
  update(hostIds: readonly string[]): void;
  // Asks every host's source again (Check again).
  recheck(): void;
  checking: boolean;
}

export function useHostVersions({ check }: { check: boolean }): HostVersions {
  const hosts = useHosts();
  useSyncExternalStore(subscribeLinks, linksVersion);
  useSyncExternalStore(subscribeStore, storeVersion);
  const queryClient = useQueryClient();
  const [mountedAt] = useState(Date.now);
  const [now, setNow] = useState(Date.now);
  // Check again: the next answers ask each host's source afresh.
  const fresh = useRef(false);
  const pending = store().pending;

  const queries = useQueries({
    queries: hosts.map((host) => ({
      queryKey: versionKey(host.serverId, check),
      queryFn: async (): Promise<PluginVersion> => {
        const transport = transportFor(host.serverId);
        if (!transport) throw new Error("Multica isn't reachable on this host");
        return transport.rpc(pluginVersionRpc, { check, ...(fresh.current ? { fresh: true } : {}) });
      },
      enabled: transportFor(host.serverId) !== null || pending.has(host.serverId),
      retry: false,
      staleTime: check ? CHECK_TTL_MS : 30_000,
      refetchInterval: (query: { state: { data?: PluginVersion } }) =>
        pending.has(host.serverId) || query.state.data?.update?.state === "running" || store().mismatch.has(host.serverId) ? POLL_MS : false,
    })),
  });

  // An answer that shows the run finished ends the wait; a host serving other client code than
  // this page runs starts the reload grace.
  const answers = queries.map((query) => `${query.dataUpdatedAt}:${query.errorUpdatedAt}`).join(",");
  useEffect(() => {
    let touched = false;
    hosts.forEach((host, index) => {
      const query = queries[index];
      const data = query?.data;
      const since = pending.get(host.serverId);
      if (since !== undefined && data?.update && data.update.state !== "running" && (query?.dataUpdatedAt ?? 0) > since && !query?.error) {
        pending.delete(host.serverId);
        touched = true;
      }
      const loaded = getLink(host.serverId)?.clientCode;
      const differs = Boolean(loaded && data?.clientCode && loaded !== data.clientCode);
      const mismatch = store().mismatch;
      if (differs && !mismatch.has(host.serverId)) {
        mismatch.set(host.serverId, Date.now());
        touched = true;
      } else if (!differs && mismatch.has(host.serverId)) {
        mismatch.delete(host.serverId);
        touched = true;
      }
    });
    if (touched) changed();
  }, [answers, linksVersion()]);

  // A clock for the waits (the reload grace, a host that never answers), only while one runs.
  const waiting = pending.size > 0 || store().mismatch.size > 0 || Date.now() - mountedAt < 15_000;
  useEffect(() => {
    if (!waiting) return;
    const timer = setInterval(() => setNow(Date.now()), POLL_MS);
    return () => clearInterval(timer);
  }, [waiting]);

  const rows = useMemo(
    () =>
      hosts.map((host, index) => {
        const query = queries[index];
        return hostRow({
          hostId: host.serverId,
          name: host.label,
          online: host.status === "online",
          linked: transportFor(host.serverId) !== null,
          waitedMs: now - mountedAt,
          version: query?.data ?? null,
          error: query?.error ? (query.error as Error).message : null,
          pendingSince: pending.get(host.serverId) ?? null,
          applyError: store().applyErrors.get(host.serverId) ?? null,
          loadedCode: getLink(host.serverId)?.clientCode,
          mismatchSince: store().mismatch.get(host.serverId) ?? null,
          now: Math.max(now, Date.now()),
        });
      }),
    [hosts, answers, now, storeVersion(), linksVersion()],
  );

  const update = useCallback(
    (hostIds: readonly string[]) => {
      const current = store();
      for (const hostId of hostIds) {
        if (current.pending.has(hostId)) continue;
        const transport = transportFor(hostId);
        current.applyErrors.delete(hostId);
        if (!transport) {
          current.applyErrors.set(hostId, "Multica isn't reachable on this host");
          continue;
        }
        current.pending.set(hostId, Date.now());
        transport.rpc(pluginUpdateRpc, {}).then(
          (answer) => {
            for (const withCheck of [true, false]) queryClient.setQueryData(versionKey(hostId, withCheck), (previous: PluginVersion | undefined) => ({ ...answer, check: answer.check ?? previous?.check ?? null }));
            changed();
          },
          (error: unknown) => {
            const message = error instanceof Error ? error.message : String(error);
            current.pending.delete(hostId);
            current.applyErrors.set(hostId, unknownRpc(message) ? MANUAL_TEXT.replace(/^Can't be updated from here: /, "") : message);
            changed();
          },
        );
      }
      changed();
    },
    [queryClient],
  );

  const recheck = useCallback(() => {
    fresh.current = true;
    void Promise.all(hosts.map((host) => queryClient.invalidateQueries({ queryKey: versionKey(host.serverId, true) }))).finally(() => {
      fresh.current = false;
    });
  }, [hosts, queryClient]);

  return { rows, update, recheck, checking: queries.some((query) => query.isFetching) };
}

// Reloads the app (the web page, or the app's JavaScript on a phone): what "Reload to finish" does
// when Paseo didn't swap a host's new client code in by itself.
export function reloadApp() {
  DevSettings.reload();
}
