import { useSettings } from "@getpaseo/plugin/client";
import { useSyncExternalStore } from "react";
import { VIEW_DEFAULTS, viewSettings, type ViewPrefs } from "../shared/contracts";

const SAVE_DELAY_MS = 400;

type Settings = ReturnType<typeof useSettings<typeof viewSettings.schema>>;

let overlay: Partial<ViewPrefs> = {};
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

export function updateViewPrefs(change: Partial<ViewPrefs>) {
  overlay = { ...overlay, ...change };
  for (const listener of listeners) listener();
  scheduleSave();
}

export function useViewPrefs(): { prefs: ViewPrefs; ready: boolean } {
  const settings = useSettings(viewSettings);
  latest = settings;
  const pending = useSyncExternalStore(subscribe, () => overlay);
  const saved = settings.status === "ready" ? settings.values : VIEW_DEFAULTS;
  return { prefs: { ...saved, ...pending }, ready: settings.status === "ready" || settings.status === "invalid" || settings.status === "error" };
}
