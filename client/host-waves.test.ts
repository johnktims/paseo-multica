import assert from "node:assert/strict";
import { test } from "node:test";
import { mergeNewestFirst } from "./host-selection.ts";
import { assignWaves, newWaveState, NO_WAVE, pinsLanded, railGroups, waveOrder } from "./host-waves.ts";

test("hosts that answer together share a wave; a later host comes after", () => {
  const state = newWaveState();
  assert.deepEqual(assignWaves(state, ["a", "b"], [false, false]), [NO_WAVE, NO_WAVE]);
  // b answers first: it is wave 0 and a still waits.
  assert.deepEqual(assignWaves(state, ["a", "b"], [false, true]), [NO_WAVE, 0]);
  // a answers later: wave 1, whatever b does afterwards.
  assert.deepEqual(assignWaves(state, ["a", "b"], [true, true]), [1, 0]);
  assert.deepEqual(assignWaves(state, ["a", "b"], [true, true]), [1, 0]);
  assert.deepEqual(waveOrder([1, 0]), [1, 0]);
});

test("cached hosts (answered on the first look) are one wave, in host order", () => {
  const state = newWaveState();
  const waves = assignWaves(state, ["a", "b", "c"], [true, true, false]);
  assert.deepEqual(waves, [0, 0, NO_WAVE]);
  assert.deepEqual(waveOrder(waves), [0, 1, 2]);
  assert.deepEqual(waveOrder(assignWaves(state, ["a", "b", "c"], [true, true, true])), [0, 1, 2]);
});

test("a host turned off and on again comes in as a new answer; an error counts as an answer", () => {
  const state = newWaveState();
  assignWaves(state, ["a", "b"], [true, true]);
  assert.deepEqual(assignWaves(state, ["b"], [true]), [0]);
  assert.deepEqual(assignWaves(state, ["a", "b"], [true, true]), [1, 0]);
});

test("merging: a later wave's rows go below the earlier ones, however new they are", () => {
  const at = (row: { at: string }) => row.at;
  const lists = (waves: [number, number]) => [
    { hostId: "a", wave: waves[0], items: [{ id: "a1", at: "2026-01-03" }, { id: "a2", at: "2026-01-01" }] },
    { hostId: "b", wave: waves[1], items: [{ id: "b1", at: "2026-01-02" }] },
  ];
  assert.deepEqual(mergeNewestFirst(lists([0, 0]), at).map((row) => row.item.id), ["a1", "b1", "a2"]);
  assert.deepEqual(mergeNewestFirst(lists([1, 0]), at).map((row) => row.item.id), ["b1", "a1", "a2"]);
  assert.deepEqual(mergeNewestFirst(lists([0, 1]), at).map((row) => row.item.id), ["a1", "a2", "b1"]);
});

test("rail groups: nothing held before the first answer, then a row held for each host still waiting", () => {
  const state = newWaveState();
  const keys = ["laptop", "build"];
  assert.deepEqual(railGroups(assignWaves(state, keys, [false, false])), ["hidden", "hidden"]);
  // Build box answers first: it opens and Laptop holds one row's place.
  assert.deepEqual(railGroups(assignWaves(state, keys, [false, true])), ["reserved", "open"]);
  // Laptop answers later: it fills the held row as a collapsed group, whatever Build box does next.
  assert.deepEqual(railGroups(assignWaves(state, keys, [true, true])), ["late", "open"]);
  assert.deepEqual(railGroups(assignWaves(state, keys, [true, true])), ["late", "open"]);
});

test("rail groups: hosts that answer together, or were cached, all open", () => {
  const state = newWaveState();
  assert.deepEqual(railGroups(assignWaves(state, ["a", "b", "c"], [true, true, true])), ["open", "open", "open"]);
  assert.deepEqual(railGroups([]), []);
});

test("rail groups: a host turned on again comes back late, below the rows shown", () => {
  const state = newWaveState();
  assignWaves(state, ["a", "b"], [true, true]);
  assignWaves(state, ["a"], [true]);
  assert.deepEqual(railGroups(assignWaves(state, ["a", "b"], [true, false])), ["open", "reserved"]);
  assert.deepEqual(railGroups(assignWaves(state, ["a", "b"], [true, true])), ["open", "late"]);
});

test("rail groups: a host's pins that answer before its project tree wait for the tree", () => {
  const pins = newWaveState();
  const keys = ["laptop", "build"];
  // Both hosts' pins answer at once, but Laptop's tree is slow: Laptop's pins hold a row instead of
  // opening, so its pinned project can't grow the Pinned section when the tree lands.
  assert.deepEqual(pinsLanded([true, true], [false, true]), [false, true]);
  assert.deepEqual(railGroups(assignWaves(pins, keys, pinsLanded([true, true], [false, true]))), ["reserved", "open"]);
  assert.deepEqual(railGroups(assignWaves(pins, keys, pinsLanded([true, true], [true, true]))), ["late", "open"]);
  // A tree that failed still lets the pins land (its pinned projects can't be named either way).
  assert.deepEqual(pinsLanded([true], [true]), [true]);
  assert.deepEqual(pinsLanded([false], [true]), [false]);
});
