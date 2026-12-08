// The device's view settings (shared by every host's installation of this plugin on the device),
// with local edits applied at once and saved shortly after.
import { useSettings } from "@getpaseo/plugin/client";
import { useCallback, useSyncExternalStore } from "react";
import { viewSettings, type ViewPrefs, type ViewSettings } from "../shared/contracts";
import { applyChange, prefsFor } from "./view-prefs-model";
import { sourceKey, useSource } from "./source";

const SAVE_DELAY_MS = 400;
const DEFAULTS: ViewSettings = viewSettings.schema.parse({});

type Settings = ReturnType<typeof useSettings<typeof viewSettings.schema>>;

// Local edits not yet saved, as the whole settings object they produce.
let pending: ViewSettings | null = null;
let latest: Settings | null = null;
let timer: ReturnType<typeof setTimeout> | null = null;
const listeners = new Set<() => void>();

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

function emit() {
  for (const listener of listeners) listener();
}

function saved(): ViewSettings {
  return latest?.status === "ready" ? latest.values : DEFAULTS;
}

async function flush() {
  timer = null;
  const settings = latest;
  const values = pending;
  if (!values) return;
  if (!settings || settings.status !== "ready") return scheduleSave();
  const ok = await settings.save(values, settings.revision);
  if (!ok) {
    await settings.reload();
    return scheduleSave();
  }
  if (pending === values) {
    pending = null;
    emit();
  }
}

function scheduleSave() {
  if (timer) clearTimeout(timer);
  timer = setTimeout(() => void flush(), SAVE_DELAY_MS);
}

export function updateViewSettings(change: (current: ViewSettings) => ViewSettings) {
  pending = change(pending ?? saved());
  emit();
  scheduleSave();
}

export function useViewSettings(): { settings: ViewSettings; ready: boolean } {
  const settings = useSettings(viewSettings);
  latest = settings;
  const local = useSyncExternalStore(subscribe, () => pending);
  const ready = settings.status === "ready" || settings.status === "invalid" || settings.status === "error";
  return { settings: local ?? (settings.status === "ready" ? settings.values : DEFAULTS), ready };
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
