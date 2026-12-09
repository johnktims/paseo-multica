// "Archived LUM-6." with Undo, for ten seconds after archiving or snoozing from an open ticket. It
// lives outside any screen so that it survives moving on to the next ticket's screen, and on
// globalThis (like drafts.ts) so that it survives a hop to another host's screen too: each host's
// installation has its own copy of this module, and the next ticket may be on another host. `undo`
// is the original host's own call, so Undo reaches the host the ticket lives on.
import { useEffect, useSyncExternalStore } from "react";

export const UNDO_TOAST_MS = 10_000;

export interface UndoToast {
  text: string;
  undo(): void;
  until: number;
}

interface Store {
  current: UndoToast | null;
  listeners: Set<() => void>;
}

function store(): Store {
  const scope = globalThis as unknown as Record<symbol, Store | undefined>;
  return (scope[Symbol.for("paseo-multica.undo-toast.v1")] ??= { current: null, listeners: new Set() });
}

function set(next: UndoToast | null) {
  const shared = store();
  shared.current = next;
  for (const listener of [...shared.listeners]) listener();
}

export function showUndoToast(text: string, undo: () => void, now = Date.now()) {
  set({ text, undo, until: now + UNDO_TOAST_MS });
}

export function dismissUndoToast() {
  set(null);
}

// The toast still on offer at `now`, if any.
export function currentUndoToast(now = Date.now()): UndoToast | null {
  const current = store().current;
  return current && current.until > now ? current : null;
}

const subscribe = (listener: () => void) => {
  const shared = store();
  shared.listeners.add(listener);
  return () => void shared.listeners.delete(listener);
};

// For its remaining seconds, whichever ticket screen is on top shows it.
export function useUndoToast(): UndoToast | null {
  const current = useSyncExternalStore(subscribe, () => store().current);
  useEffect(() => {
    if (!current) return;
    const timer = setTimeout(() => store().current === current && set(null), Math.max(0, current.until - Date.now()));
    return () => clearTimeout(timer);
  }, [current]);
  return current && current.until > Date.now() ? current : null;
}
