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

// Local edits not yet saved, as change functions (see settings-queue.ts). Shared by every host's
// copy of this module on the device (on globalThis), so a screen opened by another host's copy
// right after an edit (routing.ts) already shows it. The key carries a version: a copy with a
// different queue shape keeps its own.
interface Shared {
  queue: ChangeQueue<ViewSettings>;
  latest: Settings | null;
  timer: ReturnType<typeof setTimeout> | null;
  version: number;
  listeners: Set<() => void>;
}

const SHARED_KEY = Symbol.for("paseo-plugin-multica.view-settings.v1");
const shared: Shared = ((globalThis as unknown as Record<symbol, Shared | undefined>)[SHARED_KEY] ??= {
  queue: new ChangeQueue<ViewSettings>(DEFAULTS),
  latest: null,
  timer: null,
  version: 0,
  listeners: new Set(),
});
const queue = shared.queue;

function subscribe(listener: () => void) {
  shared.listeners.add(listener);
  return () => shared.listeners.delete(listener);
}

function emit() {
  shared.version += 1;
  for (const listener of [...shared.listeners]) listener();
}

const port: SettingsPort<ViewSettings> = {
  read: () => {
    const latest = shared.latest;
    return latest?.status === "ready" ? { status: "ready", values: latest.values, revision: latest.revision } : { status: latest?.status === "invalid" || latest?.status === "error" ? latest.status : "loading" };
  },
  save: (values, revision) => (shared.latest?.status === "ready" ? shared.latest.save(values, revision) : Promise.resolve(false)),
  reload: async () => {
    if (shared.latest?.status === "ready") await shared.latest.reload();
  },
};

async function flush() {
  shared.timer = null;
  const result = await queue.flush(port);
  // Not loaded yet, or a conflict: try again shortly (the next render brings the fresh values).
  if (result !== "done" || queue.pending) scheduleSave();
}

function scheduleSave() {
  if (shared.timer) clearTimeout(shared.timer);
  shared.timer = setTimeout(() => void flush(), SAVE_DELAY_MS);
}

export function updateViewSettings(change: (current: ViewSettings) => ViewSettings) {
  queue.push(change);
  emit();
  scheduleSave();
}

export function useViewSettings(): { settings: ViewSettings; ready: boolean } {
  const settings = useSettings(viewSettings);
  shared.latest = settings;
  const seen = useSyncExternalStore(subscribe, () => shared.version);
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
