import assert from "node:assert/strict";
import { mkdtemp, readFile, rm, writeFile, mkdir } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { deletePreset, EMPTY_FILTERS, savePreset, STARTER_PRESETS } from "../shared/inbox-presets.ts";
import { listPresets, parsePresets, presetsPath, putInboxPresets } from "./inbox-presets.ts";

test("a host keeps presets in its plugin data: starters until the first save, merged by id, one write at a time", async () => {
  const dir = await mkdtemp(join(tmpdir(), "inbox-presets-"));
  const before = process.env.PASEO_MULTICA_DATA;
  process.env.PASEO_MULTICA_DATA = join(dir, "data");
  try {
    assert.deepEqual(await listPresets(), STARTER_PRESETS);
    // Recent times: a host drops deleted markers older than 30 days.
    const at = (seconds: number) => new Date(Date.now() - 60_000 + seconds * 1000).toISOString();
    const a = savePreset(STARTER_PRESETS, "Alpha", { ...EMPTY_FILTERS, unread: true }, at(0), "preset-a");
    const b = savePreset([...STARTER_PRESETS, a], "Beta", { ...EMPTY_FILTERS, labels: ["name:bug"] }, at(1), "preset-b");
    // Two puts at once (two devices): both land.
    await Promise.all([putInboxPresets([a]), putInboxPresets([b])]);
    const list = await listPresets();
    assert.deepEqual(list.map((preset) => preset.id).sort(), ["preset-a", "preset-b", ...STARTER_PRESETS.map((preset) => preset.id)].sort());
    // An older copy doesn't win; a delete leaves a marker.
    await putInboxPresets([{ ...a, name: "Stale", revision: 0 }, deletePreset(b, at(2))]);
    const after = await listPresets();
    assert.equal(after.find((preset) => preset.id === "preset-a")!.name, "Alpha");
    assert.equal(after.find((preset) => preset.id === "preset-b")!.deleted, true);
    const file = JSON.parse(await readFile(presetsPath(), "utf8"));
    assert.equal(file.version, 1);
  } finally {
    if (before === undefined) delete process.env.PASEO_MULTICA_DATA;
    else process.env.PASEO_MULTICA_DATA = before;
    await rm(dir, { recursive: true, force: true });
  }
});

test("a damaged file or entry doesn't break the list", async () => {
  assert.deepEqual(parsePresets("{not json"), STARTER_PRESETS);
  assert.deepEqual(parsePresets(JSON.stringify({ version: 1, presets: [{ id: "x" }] })), []);
  const dir = await mkdtemp(join(tmpdir(), "inbox-presets-"));
  try {
    await mkdir(dir, { recursive: true });
    await writeFile(join(dir, "inbox-presets.json"), "[]");
    assert.deepEqual(parsePresets("[]"), STARTER_PRESETS);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
