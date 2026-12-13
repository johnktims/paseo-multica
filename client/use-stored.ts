// A piece of screen state kept in the session store (drafts.ts) instead of the component, so it
// survives the screen being drawn again after a layout flip (a phone's rotation, issue #187). `null`
// clears it. The value must not be a string that is empty (drafts.ts drops those).
import { useSyncExternalStore } from "react";
import { useRef } from "react";
import { readDraft, watchDraft, writeDraft } from "./drafts";
import { justFlipped } from "./layout-flip";

export function useStored<T>(key: string): [T | null, (value: T | null) => void] {
  const value = useSyncExternalStore(
    (listener) => watchDraft(key, listener),
    () => readDraft<T>(key) ?? null,
    () => null,
  );
  return [value, (next) => writeDraft(key, next)];
}

// useState, backed by the session store under `key`: the same call shape, but the value outlives the
// component. A value equal to `initial` is not kept (the store only holds what was changed), and the
// owner clears it by setting `initial` back (a send, Done, an explicit close).
//
// `afterFlip`: for state that belongs to one visit (the tab a page shows, a sheet that is open), not to
// something typed: only a mount that follows a layout flip finds it; any other mount starts afresh.
export function useStoredState<T>(key: string, initial: T, options: { afterFlip?: boolean } = {}): [T, (next: T | ((current: T) => T)) => void] {
  const checked = useRef(false);
  if (!checked.current) {
    checked.current = true;
    if (options.afterFlip && !justFlipped()) writeDraft(key, null);
  }
  const [stored, write] = useStored<T>(key);
  const current = stored ?? initial;
  const same = (a: T, b: T) => a === b || JSON.stringify(a) === JSON.stringify(b);
  return [
    current,
    (next) => {
      const now = (readDraft<T>(key) ?? null) ?? initial;
      const value = typeof next === "function" ? (next as (current: T) => T)(now) : next;
      write(same(value, initial) ? null : value);
    },
  ];
}
