// How many cards each board column draws (issue #128), kept outside the board's React state (issue
// #135): drawing more re-renders the columns only, never the board's header, pickers and dialogs.
import { useSyncExternalStore } from "react";

export interface Pager {
  // Cards drawn per column.
  get(): number;
  set(limit: number): void;
  subscribe(listener: () => void): () => void;
  // What the scroll asked for (drawn a couple per frame until reached), the frame drawing it, and
  // when the board last scrolled (the idle fill waits for it to sit still).
  wanted: number;
  pump: number | null;
  lastScroll: number;
}

export function createPager(initial: number): Pager {
  let limit = initial;
  const listeners = new Set<() => void>();
  return {
    get: () => limit,
    set(next) {
      if (next === limit) return;
      limit = next;
      for (const listener of [...listeners]) listener();
    },
    subscribe(listener) {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
    wanted: initial,
    pump: null,
    lastScroll: 0,
  };
}

export function usePagerLimit(pager: Pager): number {
  return useSyncExternalStore(pager.subscribe, pager.get, pager.get);
}
