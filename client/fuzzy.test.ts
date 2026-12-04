import assert from "node:assert/strict";
import { test } from "node:test";
import type { Tree } from "../shared/contracts.ts";
import { fuzzyScore, searchTree } from "./fuzzy.ts";

const project = (id: string, title: string) => ({ id, title, issueCount: 0, lastActivityAt: null });

const tree: Tree = {
  folders: [
    { id: "f-ops", name: "Operations", parentId: null, projects: [project("p-ship", "Ship the onboarding flow")] },
    { id: "f-sec", name: "Sector Beta", parentId: null, projects: [project("p-rapid", "Rapid Audit Job Scheduler")] },
  ],
  unfiled: [project("p-game", "Game prototype")],
  foldersError: null,
};

test("matches a subsequence case-insensitively and rejects non-matches", () => {
  assert.notEqual(fuzzyScore("rajs", "Rapid Audit Job Scheduler"), null);
  assert.equal(fuzzyScore("xyz", "Rapid Audit Job Scheduler"), null);
});

test("ranks word-start and consecutive matches above scattered ones", () => {
  const wordStarts = fuzzyScore("ge", "Green energy")!;
  const midWord = fuzzyScore("ge", "budget")!;
  assert.ok(wordStarts > midWord);
});

test("searches folders and projects together with the folder path", () => {
  const results = searchTree(tree, "sec");
  assert.deepEqual(results[0], { kind: "folder", id: "f-sec", label: "Sector Beta", path: null });
  const rapid = searchTree(tree, "rapid")[0];
  assert.deepEqual(rapid, { kind: "project", id: "p-rapid", label: "Rapid Audit Job Scheduler", path: "Sector Beta" });
  assert.equal(searchTree(tree, "game")[0]?.path, "Unfiled");
});

test("an empty query returns nothing so the tree shows instead", () => {
  assert.deepEqual(searchTree(tree, "  "), []);
});
