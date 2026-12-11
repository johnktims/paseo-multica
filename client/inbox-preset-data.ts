// Inbox presets (issue #138) as one list over the shown hosts: each host keeps its own copy
// (server/inbox-presets.ts), merged by id with the newest change winning (shared/inbox-presets.ts).
// A change goes to every shown host, and a host found behind the others is brought up to date, so
// the hosts agree again after one was off. A host without presets (an older plugin) is left out. The
// device keeps the merged list too (inbox-filter-prefs.ts), so presets show at once and with every
// host down; a preset made while every host was down reaches them when they answer.
import { useToast } from "@getpaseo/plugin/client/ui";
import { useQueries, useQueryClient } from "@tanstack/react-query";
import { useEffect } from "react";
import { inboxPresetsPutRpc, inboxPresetsRpc, type InboxPreset } from "../shared/contracts";
import { behind, mergePresets, shownPresets, STARTER_PRESETS } from "../shared/inbox-presets";
import type { InboxFilterState } from "./inbox-filter-prefs";
import { callOn, keyFor, type Source } from "./source";

export interface Presets {
  // The presets in order (deleted ones left out), and every copy including deleted markers.
  list: InboxPreset[];
  merged: InboxPreset[];
  // True once a shown host answered: presets can be saved.
  available: boolean;
  loading: boolean;
  write(changed: readonly InboxPreset[]): void;
}

const hostSource = (hostId: string): Source => ({ hostId, connection: null });
const presetKey = (hostId: string) => keyFor(hostSource(hostId), "inbox-presets");

// Hosts brought up to date this session, by what they were sent, so a repair runs once.
const repaired = new Set<string>();

export function usePresets(sources: readonly Source[], prefs: InboxFilterState): Presets {
  const hostIds = [...new Set(sources.map((source) => source.hostId))];
  const queryClient = useQueryClient();
  const toast = useToast();
  const queries = useQueries({
    queries: hostIds.map((hostId) => ({
      queryKey: presetKey(hostId),
      queryFn: () => callOn(hostSource(hostId), inboxPresetsRpc, {}),
      staleTime: 30_000,
      retry: false,
    })),
  });
  const answered = hostIds.flatMap((hostId, index) => (queries[index]?.data ? [{ hostId, list: queries[index].data }] : []));
  // Nothing saved anywhere yet (every host down on first use): the starters.
  const device = prefs.presets.length ? prefs.presets : answered.length ? [] : [...STARTER_PRESETS];
  const merged = mergePresets([device, ...answered.map((host) => host.list)]);
  const mergedKey = merged.map((preset) => `${preset.id}@${preset.revision}@${preset.updatedAt}`).sort().join(",");
  const deviceKey = prefs.presets.map((preset) => `${preset.id}@${preset.revision}@${preset.updatedAt}`).sort().join(",");
  useEffect(() => {
    if (prefs.ready && answered.length && mergedKey !== deviceKey) prefs.setPresets(merged);
  }, [prefs.ready, mergedKey, deviceKey]);
  const loading = queries.some((query) => query.data === undefined && !query.error);

  function send(hostId: string, presets: readonly InboxPreset[]) {
    queryClient.setQueryData<InboxPreset[]>(presetKey(hostId), (current) => mergePresets([current ?? [], presets]));
    return callOn(hostSource(hostId), inboxPresetsPutRpc, { presets: [...presets] }).then((list) => queryClient.setQueryData(presetKey(hostId), list));
  }

  // A host missing a change the others have gets it.
  const repairs = loading ? [] : answered.map((host) => ({ hostId: host.hostId, missing: behind(host.list, merged) })).filter((host) => host.missing.length > 0);
  const repairKey = repairs.map((host) => `${host.hostId}:${host.missing.map((preset) => `${preset.id}@${preset.updatedAt}`).join(",")}`).join(";");
  useEffect(() => {
    for (const host of repairs) {
      const key = `${host.hostId}:${host.missing.map((preset) => `${preset.id}@${preset.updatedAt}`).join(",")}`;
      if (repaired.has(key)) continue;
      repaired.add(key);
      void send(host.hostId, host.missing).catch(() => {});
    }
  }, [repairKey]);

  return {
    list: shownPresets(merged),
    merged,
    available: answered.length > 0,
    loading,
    write(changed) {
      if (changed.length === 0) return;
      prefs.setPresets(mergePresets([merged, changed]));
      for (const host of answered) send(host.hostId, changed).catch((error: Error) => toast.error(`Couldn't save the preset: ${error.message}`));
    },
  };
}
