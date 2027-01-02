// The section each wide Multica screen shows now. A wide layout switches sections in place, while
// Paseo works a screen's title out from the params it was opened with, so the screen notes its
// section here, the title reads it (screen-title.ts), and a change has Paseo ask again
// (index.client.tsx). A phone's sections are screens of their own and note nothing.
//
// The title and the screen both run in the copy of the plugin on the screen's host, so this is
// module state, not shared between copies like sidebar-presence.ts.
import { useLayoutEffect } from "react";
import { boardSectionFromParams, type Section } from "./nav-sections.ts";

type Params = Record<string, string | undefined>;

const sections = new Map<string, Section>();
const listeners = new Set<() => void>();

// Paseo hands the title and the screen the same params, in an order of its own.
function keyOf(params: Params): string {
  return JSON.stringify(Object.keys(params).sort().map((key) => [key, params[key]]));
}

export function wideSectionOf(params: Params): Section | undefined {
  return sections.get(keyOf(params));
}

// Notes what the screen opened with `params` shows; null when it is gone or a phone's. Tells the
// listeners only when that differs from what the title said before.
export function noteWideSection(params: Params, section: Section | null): void {
  const key = keyOf(params);
  const opened = boardSectionFromParams(params);
  const before = sections.get(key) ?? opened;
  if (section) sections.set(key, section);
  else sections.delete(key);
  if ((section ?? opened) !== before) for (const listener of [...listeners]) listener();
}

export function onWideSectionChange(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

// In a layout effect, so the title changes in the same frame as the section.
export function useWideSection(params: Params, section: Section | null): void {
  const key = keyOf(params);
  useLayoutEffect(() => noteWideSection(params, section), [key, section]);
  useLayoutEffect(() => () => noteWideSection(params, null), [key]);
}
