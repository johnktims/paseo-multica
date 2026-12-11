// The inbox filter in use on this device (issue #138), and the preset it came from. It changes only
// when the user changes it: switching tabs, leaving the inbox, opening a row, a reload or a restart
// keep it. Saved shortly after a change and shared by every host's copy of the plugin on the device
// (client/device-store.ts). Values of connections not shown are left out while they aren't
// (inbox-filter.ts shownFilters), never removed here.
import { inboxFilterSettings, type InboxFilters, type InboxPreset } from "../shared/contracts";
import { EMPTY_FILTERS } from "../shared/inbox-presets";
import { createDeviceStore } from "./device-store";

const store = createDeviceStore(inboxFilterSettings, "paseo-plugin-multica.inbox-filters.v1");

export type FilterChange = InboxFilters | ((current: InboxFilters) => InboxFilters);

export interface InboxFilterState {
  filters: InboxFilters;
  presetId: string | null;
  // False until the saved filter has loaded (or failed to): the list waits rather than flashing
  // every row first.
  ready: boolean;
  // Changes the filter, keeping the preset it came from (the switcher then says "edited").
  set(next: FilterChange): void;
  // Picks a preset's filter (null: All, no filter).
  choose(presetId: string | null, filters: InboxFilters): void;
  // The presets as last merged on this device (client/inbox-preset-data.ts keeps it).
  presets: InboxPreset[];
  setPresets(presets: InboxPreset[]): void;
}

export function useInboxFilters(): InboxFilterState {
  const { values, ready } = store.use();
  return {
    filters: ready ? values.filters : EMPTY_FILTERS,
    presetId: ready ? values.presetId : null,
    ready,
    set(next) {
      store.update((current) => ({ ...current, filters: typeof next === "function" ? next(current.filters) : next }));
    },
    choose(presetId, filters) {
      store.update((current) => ({ ...current, presetId, filters: structuredClone(filters) }));
    },
    presets: ready ? values.presets : [],
    setPresets(presets) {
      store.update((current) => ({ ...current, presets }));
    },
  };
}
