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
