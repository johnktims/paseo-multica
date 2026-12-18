import { useEffect } from "react";

// The plugin's open dialogs, pickers and sheets (client/modal.tsx counts each one). The phone's
// ticket reader over the Inbox drawer is a native modal of its own: Escape or Android's Back reaches
// it as well as the picker on top, and must only close the picker. A layer that closed a moment ago
// still counts, because the picker's own Escape handler can run first.
const state = { open: 0, closedAt: 0 };
const RECENT_MS = 300;

export function layerOpen(): boolean {
  return state.open > 0 || Date.now() - state.closedAt < RECENT_MS;
}

export function useLayer(open: boolean) {
  useEffect(() => {
    if (!open) return;
    state.open += 1;
    return () => {
      state.open -= 1;
      state.closedAt = Date.now();
    };
  }, [open]);
}
