// "The Multica sidebar view is on screen": the sidebar view counts itself in while mounted, and a
// wide Multica screen then drops its own rail, which would show the same navigation twice. The
// sidebar view and the screen can come from different installations of the plugin (one per host,
// each with its own copy of this module), so the count lives on globalThis like the host links.
import { useEffect, useRef, useSyncExternalStore } from "react";

interface Presence {
  count: number;
  compactInbox: number;
  // What the wide Multica screen shows, so the sidebar view can highlight it in place of the rail.
  current: unknown;
  listeners: Set<() => void>;
}

const KEY = Symbol.for("paseo-plugin-multica.sidebar-view");

function presence(): Presence {
  const scope = globalThis as unknown as Record<symbol, Presence | undefined>;
  return (scope[KEY] ??= { count: 0, compactInbox: 0, current: null, listeners: new Set() });
}

function notify() {
  for (const listener of [...presence().listeners]) listener();
}

function change(delta: number) {
  const current = presence();
  current.count = Math.max(0, current.count + delta);
  notify();
}

function subscribe(listener: () => void) {
  const current = presence();
  current.listeners.add(listener);
  return () => current.listeners.delete(listener);
}

// Called by the sidebar view with whether it is on screen. Paseo keeps the view mounted while the
// sidebar is collapsed, so this goes by its laid-out width (zero when hidden), not by mounting.
export function useSidebarViewPresence(): (width: number) => void {
  const shown = useRef(false);
  useEffect(
    () => () => {
      if (shown.current) change(-1);
      shown.current = false;
    },
    [],
  );
  return (width) => {
    const now = width > 0;
    if (now === shown.current) return;
    shown.current = now;
    change(now ? 1 : -1);
  };
}

export function useSidebarViewShown(): boolean {
  return useSyncExternalStore(subscribe, () => presence().count > 0);
}

// On compact layouts the Inbox belongs to the selected sidebar view. The host can keep
// that view mounted while its drawer is closed, so this signal is independent of its width.
export function useRegisterCompactInboxSidebar(): void {
  useEffect(() => {
    presence().compactInbox = (presence().compactInbox ?? 0) + 1;
    notify();
    return () => {
      presence().compactInbox -= 1;
      notify();
    };
  }, []);
}

export function useCompactInboxSidebar(): boolean {
  return useSyncExternalStore(subscribe, () => (presence().compactInbox ?? 0) > 0);
}

// The wide screen says what it shows (null when it closes); the sidebar view reads it.
export function useSharedCurrent<T>(value: T | null, key: string): void {
  useEffect(() => {
    presence().current = value;
    notify();
    return () => {
      presence().current = null;
      notify();
    };
  }, [key]);
}

export function useCurrentOnScreen<T>(): T | null {
  return useSyncExternalStore(subscribe, () => presence().current as T | null);
}
