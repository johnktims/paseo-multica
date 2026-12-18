// The sidebar and workspace may come from different hosts' installations, so their shared state
// lives on globalThis like the host links.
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

// The selected Paseo sidebar keeps ownership of Inbox when collapsed. Keep the shared field name
// used by older installations on other hosts.
export function useRegisterInboxSidebar(): void {
  useEffect(() => {
    presence().compactInbox = (presence().compactInbox ?? 0) + 1;
    notify();
    return () => {
      presence().compactInbox -= 1;
      notify();
    };
  }, []);
}

function inboxSidebarNow(): boolean {
  return (presence().compactInbox ?? 0) > 0;
}

export function useInboxSidebar(): boolean {
  return useSyncExternalStore(subscribe, inboxSidebarNow);
}

// For screen titles, which Paseo asks for outside React.
export { inboxSidebarNow };

// Calls back when the sidebar takes or releases the Inbox (not on other presence changes).
export function onInboxSidebarChange(listener: () => void): () => void {
  let last = inboxSidebarNow();
  return subscribe(() => {
    const now = inboxSidebarNow();
    if (now === last) return;
    last = now;
    listener();
  });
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

// Tickets the workspace has on screen (a ticket page outside the sidebar's drawer), by full identity
// (ticketIdentity in client/reader-stack.ts), so the sidebar's Resume and swipe left know whether
// its ticket is still there to go back to.
const TICKETS = Symbol.for("paseo-plugin-multica.workspace-tickets");

function workspaceTickets(): Map<string, number> {
  const scope = globalThis as unknown as Record<symbol, Map<string, number> | undefined>;
  return (scope[TICKETS] ??= new Map());
}

export function useWorkspaceTicket(key: string | null): void {
  useEffect(() => {
    if (!key) return;
    const tickets = workspaceTickets();
    tickets.set(key, (tickets.get(key) ?? 0) + 1);
    return () => {
      const left = (tickets.get(key) ?? 1) - 1;
      if (left > 0) tickets.set(key, left);
      else tickets.delete(key);
    };
  }, [key]);
}

export function workspaceShowsTicket(key: string): boolean {
  return (workspaceTickets().get(key) ?? 0) > 0;
}
