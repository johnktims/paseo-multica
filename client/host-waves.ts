// Several hosts answer at different times (issue #155). A list that merges them must never move what
// is already on screen because a slower host answered: so each host belongs to the "wave" in which
// its first answer was seen. Hosts that answered together (or were cached already when the screen
// opened) share a wave and merge as usual; a host that answers later joins a later wave and its rows
// come in below everything shown, never between rows the reader is looking at. Hosts that haven't
// answered yet have no wave, and their section waits at the end behind a skeleton.
import { useRef } from "react";

export const NO_WAVE = Number.POSITIVE_INFINITY;

export interface WaveState {
  waves: Map<string, number>;
  next: number;
}

export function newWaveState(): WaveState {
  return { waves: new Map(), next: 0 };
}

// The wave of each key, in key order. `landed[i]`: key i has answered (with rows or an error).
// Idempotent for the same input, so it is safe to call while rendering. A key that is no longer
// shown forgets its wave, so turning a host off and on again comes in below like a new answer.
export function assignWaves(state: WaveState, keys: readonly string[], landed: readonly boolean[]): number[] {
  const present = new Set(keys);
  for (const key of [...state.waves.keys()]) if (!present.has(key)) state.waves.delete(key);
  let batch: number | null = null;
  keys.forEach((key, index) => {
    if (landed[index] && !state.waves.has(key)) {
      batch ??= state.next++;
      state.waves.set(key, batch);
    }
    if (!landed[index]) state.waves.delete(key);
  });
  return keys.map((key) => state.waves.get(key) ?? NO_WAVE);
}

export function useHostWaves(keys: readonly string[], landed: readonly boolean[]): number[] {
  const state = useRef<WaveState | null>(null);
  state.current ??= newWaveState();
  return assignWaves(state.current, keys, landed);
}

// Key indexes in display order: by wave, then in the hosts' own order.
export function waveOrder(waves: readonly number[]): number[] {
  return waves.map((wave, index) => ({ wave, index })).sort((a, b) => (a.wave === b.wave ? a.index - b.index : a.wave < b.wave ? -1 : 1)).map((entry) => entry.index);
}

// A section in a fixed column (the navigation's Projects and Pinned) has rows under it that the reader
// is already looking at, so a host answering later can't grow it without pushing those down. Once the
// first host has answered, each host still waiting holds one row's place ("reserved"); when it answers
// later it fills that row as a collapsed group ("late") the reader can open, so nothing below moves.
// Hosts of the first wave show their rows as usual ("open"). Before any host answers nothing is held:
// the first answer fills the column the way a skeleton fills in.
// Pinned rows name projects from the host's project tree, so a host's pins have answered only once its
// tree has too: pins that win the first wave while the tree still loads would otherwise grow the
// Pinned section when the tree lands.
export function pinsLanded(pins: readonly boolean[], trees: readonly boolean[]): boolean[] {
  return pins.map((landed, index) => landed && Boolean(trees[index]));
}

export type RailGroup = "open" | "reserved" | "late" | "hidden";

export function railGroups(waves: readonly number[]): RailGroup[] {
  const first = Math.min(...waves);
  const anyLanded = first !== NO_WAVE;
  return waves.map((wave) => (wave === NO_WAVE ? (anyLanded ? "reserved" : "hidden") : wave === first ? "open" : "late"));
}
