import assert from "node:assert/strict";
import { test } from "node:test";
import { headChange } from "./pr-head.ts";

const hunk = (text: string) => [{ oldStart: 1, oldLines: 1, newStart: 1, newLines: 1, section: "", lines: [{ kind: "add" as const, old: null, new: 1, text }] }];
const page = (sha: string, files: [string, string][]) => ({ pr: { headSha: sha }, files: files.map(([path, text]) => ({ path, hunks: hunk(text) })) }) as never;

test("no change while the head stays", () => {
  assert.equal(headChange(page("a", [["x.ts", "1"]]), page("a", [["x.ts", "2"]])), null);
});

test("lists files whose diff changed, new files and dropped files", () => {
  const seen = page("a1", [["same.ts", "1"], ["edited.ts", "1"], ["gone.ts", "1"]]);
  const now = page("b2", [["same.ts", "1"], ["edited.ts", "2"], ["added.ts", "1"]]);
  assert.deepEqual(headChange(seen, now), { from: "a1", to: "b2", files: ["edited.ts", "added.ts", "gone.ts"] });
});
