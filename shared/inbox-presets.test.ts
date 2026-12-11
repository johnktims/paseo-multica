import assert from "node:assert/strict";
import { test } from "node:test";
import type { InboxPreset } from "./contracts.ts";
import {
  behind,
  cleanName,
  cyclePreset,
  deletePreset,
  EMPTY_FILTERS,
  mergePresets,
  movePreset,
  presetState,
  putPresets,
  renamePreset,
  restorePreset,
  savePreset,
  shownPresets,
  STARTER_PRESETS,
  TOMBSTONE_MS,
  updatePreset,
} from "./inbox-presets.ts";

const T1 = "2026-03-01T10:00:00.000Z";
const T2 = "2026-03-01T11:00:00.000Z";
const T3 = "2026-03-01T12:00:00.000Z";
const mentions = { ...EMPTY_FILTERS, types: ["mention"] };

test("the starters: Mentions & assigned, Agents need me, Unread", () => {
  assert.deepEqual(
    shownPresets(STARTER_PRESETS).map((preset) => preset.name),
    ["Mentions & assigned", "Agents need me", "Unread"],
  );
});

test("save, update, rename, then the switcher's states", () => {
  const saved = savePreset(STARTER_PRESETS, "  My   mentions ", mentions, T1, "preset-a");
  assert.equal(saved.name, "My mentions");
  assert.equal(saved.position, 4);
  assert.equal(saved.revision, 1);
  const list = [...STARTER_PRESETS, saved];
  assert.deepEqual(presetState(null, EMPTY_FILTERS, list), { kind: "all" });
  assert.deepEqual(presetState(null, mentions, list), { kind: "unsaved" });
  assert.deepEqual(presetState("preset-a", mentions, list), { kind: "preset", preset: saved, edited: false });
  // Names of picked people don't make it edited.
  assert.equal((presetState("preset-a", { ...mentions, names: { x: "Y" } }, list) as { edited: boolean }).edited, false);
  const changed = { ...mentions, unread: true };
  assert.equal((presetState("preset-a", changed, list) as { edited: boolean }).edited, true);
  const updated = updatePreset(saved, changed, T2);
  assert.equal(updated.revision, 2);
  assert.equal((presetState("preset-a", changed, [updated]) as { edited: boolean }).edited, false);
  assert.equal(renamePreset(updated, "Mine", T3).name, "Mine");
  assert.equal(renamePreset(updated, "   ", T3).name, "My mentions");
  assert.equal(cleanName("x".repeat(80)).length, 60);
});

test("delete leaves a marker; Undo brings it back and wins the merge", () => {
  const saved = savePreset([], "Mine", mentions, T1, "preset-a");
  const gone = deletePreset(saved, T2);
  assert.deepEqual(shownPresets([gone]), []);
  // A preset deleted while picked is no longer the switcher's.
  assert.deepEqual(presetState("preset-a", mentions, [gone]), { kind: "unsaved" });
  const back = restorePreset(gone, T3);
  assert.equal(back.deleted, undefined);
  // A host that only saw the delete takes the restore.
  assert.deepEqual(mergePresets([[gone], [back]]), [back]);
  assert.deepEqual(mergePresets([[back], [gone]]), [back]);
});

test("the merge keeps the higher revision, then the later time, whatever the clocks", () => {
  const base = savePreset([], "Mine", mentions, T2, "preset-a");
  const a = { ...renamePreset(base, "From A", T1), revision: 3 };
  const b = { ...renamePreset(base, "From B", T3), revision: 2 };
  assert.equal(mergePresets([[a], [b]])[0]!.name, "From A");
  assert.equal(mergePresets([[b], [a]])[0]!.name, "From A");
  const c = { ...b, name: "Later", revision: 2, updatedAt: "2026-03-02T00:00:00.000Z" };
  assert.equal(mergePresets([[b], [c]])[0]!.name, "Later");
});

test("a host behind gets what it lacks, once", () => {
  const one = savePreset([], "One", mentions, T1, "preset-1");
  const two = savePreset([one], "Two", mentions, T1, "preset-2");
  const renamed = renamePreset(one, "Uno", T2);
  const merged = mergePresets([[renamed, two], [one]]);
  assert.deepEqual(behind([one], merged).map((preset) => preset.id).sort(), ["preset-1", "preset-2"]);
  assert.deepEqual(behind(merged, merged), []);
});

test("a host drops deleted markers after 30 days", () => {
  const saved = savePreset([], "Mine", mentions, T1, "preset-a");
  const gone = deletePreset(saved, T2);
  assert.equal(putPresets([saved], [gone], Date.parse(T2) + 1000).length, 1);
  assert.deepEqual(putPresets([saved], [gone], Date.parse(T2) + TOMBSTONE_MS + 1), []);
  // An older copy doesn't overwrite a newer one.
  assert.deepEqual(putPresets([gone], [saved], Date.parse(T2)), [gone]);
});

test("move swaps with the neighbour; nothing at an end; equal positions still swap", () => {
  const list: InboxPreset[] = [...STARTER_PRESETS];
  const moved = movePreset(list, "starter-unread", -1, T1);
  assert.deepEqual(
    moved.map((preset) => [preset.id, preset.position]),
    [
      ["starter-unread", 2],
      ["starter-agents-need-me", 3],
    ],
  );
  assert.deepEqual(shownPresets(mergePresets([list, moved])).map((preset) => preset.id), ["starter-mentions-assigned", "starter-unread", "starter-agents-need-me"]);
  assert.deepEqual(movePreset(list, "starter-mentions-assigned", -1, T1), []);
  const tied = [
    { ...STARTER_PRESETS[0]!, id: "x", name: "A", position: 5 },
    { ...STARTER_PRESETS[0]!, id: "y", name: "B", position: 5 },
  ];
  const swapped = mergePresets([tied, movePreset(tied, "y", -1, T1)]);
  assert.deepEqual(shownPresets(swapped).map((preset) => preset.id), ["y", "x"]);
});

test("the cycle keys go All, each preset, back to All", () => {
  const list = [...STARTER_PRESETS];
  assert.equal(cyclePreset(list, null, 1)?.id, "starter-mentions-assigned");
  assert.equal(cyclePreset(list, "starter-unread", 1), null);
  assert.equal(cyclePreset(list, null, -1)?.id, "starter-unread");
  assert.equal(cyclePreset(list, "gone", 1)?.id, "starter-mentions-assigned");
  assert.equal(cyclePreset([], null, 1), null);
});
