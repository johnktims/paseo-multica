import assert from "node:assert/strict";
import { test } from "node:test";
import { mergeNewestFirst } from "./host-selection.ts";
import { assignWaves, newRailState, newWaveState, NO_WAVE, railGroups, railOrder, waveOrder } from "./host-waves.ts";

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

// The navigation's Projects and Pinned (SWE-1468): t is milliseconds since the first answer.
const both = { tree: true, pins: true };
const none = { tree: false, pins: false };
const treeOnly = { tree: true, pins: false };
const pinsOnly = { tree: false, pins: true };

test("rail groups: nothing held before any answer, then a row held for each host; a later host fills its row", () => {
  const state = newRailState();
  const keys = ["laptop", "build"];
  assert.deepEqual(railGroups(state, keys, [none, none], 0), ["hidden", "hidden"]);
  // Build box is complete first: it opens, Laptop holds one row.
  assert.deepEqual(railGroups(state, keys, [none, both], 100), ["reserved", "open"]);
  // Laptop answers 3.5 s later: it fills the held row collapsed, whatever happens next.
  assert.deepEqual(railGroups(state, keys, [both, both], 3600), ["late", "open"]);
  assert.deepEqual(railGroups(state, keys, [both, both], 9000), ["late", "open"]);
  assert.deepEqual(railOrder(["late", "open"]), [1, 0]);
});

test("rail groups: once a host's rows show, a host complete inside the window still fills its held row", () => {
  // The review's case: Build box complete at once, Laptop's tree 325 ms later. Before, Laptop opened
  // above Build box at 325 ms, moving Build box's rows and everything under them.
  const state = newRailState();
  const keys = ["laptop", "build"];
  railGroups(state, keys, [none, none], 0); // a cold start draws before any answer
  assert.deepEqual(railGroups(state, keys, [pinsOnly, both], 0), ["reserved", "open"]);
  assert.deepEqual(railOrder(["reserved", "open"]), [1, 0]);
  assert.deepEqual(railGroups(state, keys, [both, both], 325), ["late", "open"]);
  assert.deepEqual(railOrder(["late", "open"]), [1, 0]);
});

test("rail groups: hosts complete on the same draw open together, in host order", () => {
  const state = newRailState();
  const keys = ["a", "b", "c"];
  railGroups(state, keys, [none, none, none], 0); // a cold start draws before any answer
  assert.deepEqual(railGroups(state, keys, [treeOnly, none, none], 0), ["reserved", "reserved", "reserved"]);
  assert.deepEqual(railGroups(state, keys, [both, both, none], 120), ["open", "open", "reserved"]);
  assert.deepEqual(railOrder(["open", "open", "reserved"]), [0, 1, 2]);
  assert.deepEqual(railGroups(state, keys, [both, both, both], 130), ["open", "open", "late"]);
  assert.deepEqual(railGroups(newRailState(), [], [], 0), []);
});

test("rail groups: drawn afresh with hosts cached, they open on the first draw and the others fill their rows", () => {
  const state = newRailState();
  const keys = ["laptop", "build"];
  assert.deepEqual(railGroups(state, keys, [none, both], 0), ["reserved", "open"]);
  assert.deepEqual(railGroups(state, keys, [both, both], 200), ["late", "open"]);
  assert.deepEqual(railGroups(newRailState(), keys, [both, both], 0), ["open", "open"]);
});

test("rail groups: a host shows only with both its tree and its pins (pins first: held)", () => {
  const state = newRailState();
  const keys = ["laptop", "build"];
  railGroups(state, keys, [none, none], 0); // a cold start draws before any answer
  // Both hosts' pins answer, Laptop's tree is slow: Laptop holds its rows, its pinned project unnamed.
  assert.deepEqual(railGroups(state, keys, [pinsOnly, both], 0), ["reserved", "open"]);
  assert.deepEqual(railGroups(state, keys, [both, both], 3500), ["late", "open"]);
});

test("rail groups: crossed answers (each host missing a different one) both fill held rows", () => {
  // Laptop's tree is quick and its pins slow, Build box the other way round: neither is complete in
  // the first moment, so the column never grows and both fill their held rows collapsed.
  const state = newRailState();
  const keys = ["laptop", "build"];
  railGroups(state, keys, [none, none], 0);
  assert.deepEqual(railGroups(state, keys, [treeOnly, pinsOnly], 0), ["reserved", "reserved"]);
  assert.deepEqual(railGroups(state, keys, [treeOnly, both], 3500), ["reserved", "late"]);
  assert.deepEqual(railGroups(state, keys, [both, both], 5000), ["late", "late"]);
  // Held rows keep the hosts' order whichever filled first.
  assert.deepEqual(railOrder(["reserved", "late"]), [0, 1]);
  assert.deepEqual(railOrder(["late", "late"]), [0, 1]);
});

test("rail groups: a tree before its pins never draws (no re-sort when the pins land)", () => {
  // Laptop's pins are slow and Build box's tree takes 600 ms: Laptop's projects, which the pins
  // re-sort, stay held until the pins answer.
  const state = newRailState();
  const keys = ["laptop", "build"];
  railGroups(state, keys, [none, none], 0);
  assert.deepEqual(railGroups(state, keys, [treeOnly, pinsOnly], 0), ["reserved", "reserved"]);
  assert.deepEqual(railGroups(state, keys, [treeOnly, both], 600), ["reserved", "late"]);
  assert.deepEqual(railGroups(state, keys, [both, both], 3500), ["late", "late"]);
});

test("rail groups: a host turned on again comes back late, below the rows shown", () => {
  const state = newRailState();
  railGroups(state, ["a", "b"], [both, both], 0);
  railGroups(state, ["a"], [both], 10_000);
  assert.deepEqual(railGroups(state, ["a", "b"], [both, none], 10_000), ["open", "reserved"]);
  assert.deepEqual(railGroups(state, ["a", "b"], [both, both], 10_200), ["open", "late"]);
});
