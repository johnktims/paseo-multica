// The device's view settings (shared by every host's installation of this plugin on the device),
// with local edits applied at once and saved shortly after.
import { useSettings } from "@getpaseo/plugin/client";
import { useCallback, useMemo, useSyncExternalStore } from "react";
import { viewSettings, type ViewPrefs, type ViewSettings } from "../shared/contracts";
import { applyChange, prefsFor } from "./view-prefs-model";
import { ChangeQueue, type SettingsPort } from "./settings-queue";
import { sourceKey, useSource } from "./source";

const SAVE_DELAY_MS = 400;
const DEFAULTS: ViewSettings = viewSettings.schema.parse({});

type Settings = ReturnType<typeof useSettings<typeof viewSettings.schema>>;

// Local edits not yet saved, as change functions (see settings-queue.ts).
const queue = new ChangeQueue<ViewSettings>(DEFAULTS);
let latest: Settings | null = null;
let timer: ReturnType<typeof setTimeout> | null = null;
let version = 0;
const listeners = new Set<() => void>();

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

function emit() {
  version += 1;
  for (const listener of listeners) listener();
}

const port: SettingsPort<ViewSettings> = {
  read: () => (latest?.status === "ready" ? { status: "ready", values: latest.values, revision: latest.revision } : { status: latest?.status === "invalid" || latest?.status === "error" ? latest.status : "loading" }),
  save: (values, revision) => (latest?.status === "ready" ? latest.save(values, revision) : Promise.resolve(false)),
  reload: async () => {
    if (latest?.status === "ready") await latest.reload();
  },
};

async function flush() {
  timer = null;
  const result = await queue.flush(port);
  // Not loaded yet, or a conflict: try again shortly (the next render brings the fresh values).
  if (result !== "done" || queue.pending) scheduleSave();
}

function scheduleSave() {
  if (timer) clearTimeout(timer);
  timer = setTimeout(() => void flush(), SAVE_DELAY_MS);
}

export function updateViewSettings(change: (current: ViewSettings) => ViewSettings) {
  queue.push(change);
  emit();
  scheduleSave();
}

export function useViewSettings(): { settings: ViewSettings; ready: boolean } {
  const settings = useSettings(viewSettings);
  latest = settings;
  const seen = useSyncExternalStore(subscribe, () => version);
  const ready = settings.status === "ready" || settings.status === "invalid" || settings.status === "error";
  const base = settings.status === "ready" ? settings.values : null;
  // Same edits over the same values give the same object, so memoised consumers stay put.
  const shown = useMemo(() => queue.view(port.read()), [seen, base]);
  return { settings: shown, ready };
}

// The surrounding source's view: its board selection, filters and last ticket.
export function useViewPrefs(): { prefs: ViewPrefs; ready: boolean } {
  const source = sourceKey(useSource());
  const { settings, ready } = useViewSettings();
  return { prefs: prefsFor(settings, source), ready };
}

export function useUpdateViewPrefs(): (change: Partial<ViewPrefs>) => void {
  const source = sourceKey(useSource());
  return useCallback((change: Partial<ViewPrefs>) => updateViewSettings((current) => applyChange(current, source, change)), [source]);
}
