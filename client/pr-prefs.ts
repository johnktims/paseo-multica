import { useSettings } from "@getpaseo/plugin/client";
import { useSyncExternalStore } from "react";
import { PR_PREFS_DEFAULTS, prSettings, type PrPrefs } from "../shared/contracts";

// Same pattern as view-prefs: changes show at once and save after a short pause.
const SAVE_DELAY_MS = 400;

type Settings = ReturnType<typeof useSettings<typeof prSettings.schema>>;

let overlay: Partial<PrPrefs> = {};
let latest: Settings | null = null;
let timer: ReturnType<typeof setTimeout> | null = null;
const listeners = new Set<() => void>();

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

async function flush() {
  timer = null;
  const settings = latest;
  if (!settings || settings.status !== "ready") return scheduleSave();
  const saved = await settings.save({ ...settings.values, ...overlay }, settings.revision);
  if (!saved) {
    await settings.reload();
    scheduleSave();
  }
}

function scheduleSave() {
  if (timer) clearTimeout(timer);
  timer = setTimeout(() => void flush(), SAVE_DELAY_MS);
}

export function updatePrPrefs(change: (current: PrPrefs) => Partial<PrPrefs>) {
  const saved = latest?.status === "ready" ? latest.values : PR_PREFS_DEFAULTS;
  overlay = { ...overlay, ...change({ ...saved, ...overlay }) };
  for (const listener of listeners) listener();
  scheduleSave();
}

export function usePrPrefs(): PrPrefs {
  const settings = useSettings(prSettings);
  latest = settings;
  const pending = useSyncExternalStore(subscribe, () => overlay);
  const saved = settings.status === "ready" ? settings.values : PR_PREFS_DEFAULTS;
  return { ...saved, ...pending };
}
