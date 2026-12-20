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

// The navigation's Projects and Pinned (SWE-1468) have rows under them that the reader is already
// looking at (Pull requests, Agents, the Paseo section), so a host can't grow them once they are on
// screen. Each host needs two answers there, its project tree and its pins: projects are listed pinned
// first, and a pinned project is named from the tree, so a host is "complete" only with both, and
// nothing of it shows before (its projects never draw in one order and then re-sort).
//
// The first answer of any host starts a short window (RAIL_FILL_MS). From then on every host holds one
// row under Projects and one under Pinned ("reserved"). A host complete within the window shows its
// rows as usual ("open"): that is the column filling in, like a skeleton. A host complete after it
// fills its held row as a collapsed group ("late") the reader can open, so nothing below moves,
// whichever of a host's two answers was the slow one. Before any answer nothing is held ("hidden").
export const RAIL_FILL_MS = 400;

export type RailGroup = "open" | "reserved" | "late" | "hidden";

export interface RailState {
  firstAnswerAt: number | null;
  complete: Map<string, "open" | "late">;
}

export function newRailState(): RailState {
  return { firstAnswerAt: null, complete: new Map() };
}

// `answered[i]`: host i's tree and pins have each answered (with data or an error). Idempotent for the
// same input, so it is safe to call while rendering. A host no longer shown, or whose answers are gone,
// forgets its group: turned on again, it comes in like a new answer.
export function railGroups(
  state: RailState,
  keys: readonly string[],
  answered: readonly { tree: boolean; pins: boolean }[],
  now: number,
): RailGroup[] {
  if (state.firstAnswerAt === null && answered.some((host) => host.tree || host.pins)) state.firstAnswerAt = now;
  const present = new Set(keys);
  for (const key of [...state.complete.keys()]) if (!present.has(key)) state.complete.delete(key);
  return keys.map((key, index) => {
    const host = answered[index]!;
    if (!(host.tree && host.pins)) {
      state.complete.delete(key);
      return state.firstAnswerAt === null ? "hidden" : "reserved";
    }
    let group = state.complete.get(key);
    if (!group) {
      group = now - state.firstAnswerAt! <= RAIL_FILL_MS ? "open" : "late";
      state.complete.set(key, group);
    }
    return group;
  });
}

// Display order: open hosts first, then the held rows, each in the hosts' own order. A held row keeps
// its place when it fills, so two late hosts never swap.
export function railOrder(groups: readonly RailGroup[]): number[] {
  const open = groups.flatMap((group, index) => (group === "open" ? [index] : []));
  const held = groups.flatMap((group, index) => (group === "reserved" || group === "late" ? [index] : []));
  return [...open, ...held];
}

export function useRailGroups(keys: readonly string[], answered: readonly { tree: boolean; pins: boolean }[]): RailGroup[] {
  const state = useRef<RailState | null>(null);
  state.current ??= newRailState();
  return railGroups(state.current, keys, answered, Date.now());
}
