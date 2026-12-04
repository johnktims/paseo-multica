import assert from "node:assert/strict";
import { test } from "node:test";
import { buildTree } from "./tree.ts";

const project = (id: string, lastActivityAt: string) => ({
  id,
  title: `Project ${id}`,
  issue_count: 1,
  last_activity_at: lastActivityAt,
});

const projects = [
  project("p1", "2026-12-01T00:00:00Z"),
  project("p2", "2026-12-03T00:00:00Z"),
  project("p3", "2026-12-02T00:00:00Z"),
];

test("files projects under their folder and sorts by last activity", () => {
  const tree = buildTree(
    projects,
    {
      folders: [
        { id: "f1", name: "Alpha" },
        { id: "f2", name: "Beta" },
      ],
      filed: [
        { project_id: "p1", folder_id: "f1" },
        { project_id: "p2", folder_id: "f1" },
      ],
    },
    null,
  );
  assert.deepEqual(
    tree.folders.find((folder) => folder.id === "f1")?.projects.map((p) => p.id),
    ["p2", "p1"],
  );
  assert.deepEqual(tree.unfiled.map((p) => p.id), ["p3"]);
  assert.equal(tree.foldersError, null);
});

test("keeps empty folders and ignores filings for unknown projects", () => {
  const tree = buildTree(
    projects,
    {
      folders: [{ id: "empty", name: "Later" }],
      filed: [{ project_id: "gone", folder_id: "empty" }],
    },
    null,
  );
  assert.deepEqual(tree.folders, [{ id: "empty", name: "Later", parentId: null, projects: [] }]);
  assert.equal(tree.unfiled.length, 3);
});

test("lists every project as unfiled when folders failed", () => {
  const tree = buildTree(projects, null, "401");
  assert.deepEqual(tree.folders, []);
  assert.deepEqual(tree.unfiled.map((p) => p.id), ["p2", "p3", "p1"]);
  assert.equal(tree.foldersError, "401");
});
