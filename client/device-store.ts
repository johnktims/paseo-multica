// A device setting that every host's installation of this plugin writes (view settings, search
// recents), with local edits applied at once and saved shortly after.
//
// Local edits not yet saved are kept as change functions (see settings-queue.ts), shared by every
// host's copy of this module on the device (on globalThis, under `key`), so a screen opened by
// another host's copy right after an edit (routing.ts) already shows it. Give `key` a version: a
// copy with a different queue shape keeps its own.
import type { SettingsDefinition } from "@getpaseo/plugin";
import { useSettings } from "@getpaseo/plugin/client";
import { useMemo, useSyncExternalStore } from "react";
import type { output as ZodOutput, ZodType } from "zod";
import { ChangeQueue, enqueueChange, type SettingsPort } from "./settings-queue";

const SAVE_DELAY_MS = 400;

interface Shared<T> {
  queue: ChangeQueue<T>;
  latest: ReturnType<typeof useSettings> | null;
  timer: ReturnType<typeof setTimeout> | null;
  version: number;
  listeners: Set<() => void>;
}

export interface DeviceStore<T> {
  update(change: (current: T) => T): void;
  // The values with local edits applied, and whether the saved ones have loaded (or failed to).
  use(): { values: T; ready: boolean };
}

export function createDeviceStore<Schema extends ZodType>(definition: SettingsDefinition<Schema>, key: string): DeviceStore<ZodOutput<Schema>> {
  type T = ZodOutput<Schema>;
  const defaults = definition.schema.parse({}) as T;
  const symbol = Symbol.for(key);
  const shared: Shared<T> = ((globalThis as unknown as Record<symbol, Shared<T> | undefined>)[symbol] ??= {
    queue: new ChangeQueue<T>(defaults),
    latest: null,
    timer: null,
    version: 0,
    listeners: new Set(),
  });
  const queue = shared.queue;

  const subscribe = (listener: () => void) => {
    shared.listeners.add(listener);
    return () => shared.listeners.delete(listener);
  };
  const emit = () => {
    shared.version += 1;
    for (const listener of [...shared.listeners]) listener();
  };
  const port: SettingsPort<T> = {
    read: () => {
      const latest = shared.latest;
      return latest?.status === "ready" ? { status: "ready", values: latest.values as T, revision: latest.revision } : { status: latest?.status === "invalid" || latest?.status === "error" ? latest.status : "loading" };
    },
    save: (values, revision) => (shared.latest?.status === "ready" ? shared.latest.save(values, revision) : Promise.resolve(false)),
    reload: async () => {
      if (shared.latest?.status === "ready") await shared.latest.reload();
    },
  };
  const scheduleSave = () => {
    if (shared.timer) clearTimeout(shared.timer);
    shared.timer = setTimeout(() => void flush(), SAVE_DELAY_MS);
  };
  const flush = async () => {
    shared.timer = null;
    const result = await queue.flush(port);
    // Not loaded yet, or a conflict: try again shortly (the next render brings the fresh values).
    if (result !== "done" || queue.pending) scheduleSave();
  };

  return {
    update(change) {
      if (!enqueueChange(queue, change, port.read())) return;
      emit();
      scheduleSave();
    },
    use() {
      const settings = useSettings(definition);
      shared.latest = settings as ReturnType<typeof useSettings>;
      const seen = useSyncExternalStore(subscribe, () => shared.version);
      const ready = settings.status === "ready" || settings.status === "invalid" || settings.status === "error";
      const base = settings.status === "ready" ? settings.values : null;
      // Same edits over the same values give the same object, so memoised consumers stay put.
      const values = useMemo(() => queue.view(port.read()), [seen, base]);
      return { values, ready };
    },
  };
}
