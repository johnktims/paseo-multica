// The plugin's open layers above a screen: dialogs, the phone chat sheet, and inline pickers. The
// sidebar reader is a native modal, so Escape (and Android's Back) reaches it even while one of
// these is open on top of it; the reader asks here first, and only the top layer closes.
import { useEffect, useRef } from "react";

type Layer = { close?(): void };
const open: Layer[] = [];
let closedAt = 0;
// A layer that closes itself on Escape may be gone by the time the reader hears the same key.
const RECENT_MS = 300;

// Closes the top layer that needs closing; true when Escape belonged to a layer (the caller leaves
// it alone), false when nothing is open over the screen.
export function closeTopLayer(): boolean {
  const top = open[open.length - 1];
  if (top) {
    top.close?.();
    return true;
  }
  return Date.now() - closedAt < RECENT_MS;
}

// `close`: for a layer nothing else closes on Escape (an inline picker on a phone). Dialogs and
// sheets close themselves and leave it out.
export function useLayer(isOpen: boolean, close?: () => void) {
  const latest = useRef(close);
  latest.current = close;
  useEffect(() => {
    if (!isOpen) return;
    const layer: Layer = close ? { close: () => latest.current?.() } : {};
    open.push(layer);
    return () => {
      const index = open.indexOf(layer);
      if (index >= 0) open.splice(index, 1);
      closedAt = Date.now();
    };
  }, [isOpen]);
}
