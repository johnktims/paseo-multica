import assert from "node:assert/strict";
import { test } from "node:test";
import { workspaceSection } from "./nav-sections.ts";

test("the workspace leaves the Inbox to the Multica sidebar", () => {
  assert.equal(workspaceSection("inbox", true, false), "board");
  assert.equal(workspaceSection("inbox", true, true), "navigation");
  // A phone's Search lives in the sidebar's Inbox too; a wide workspace keeps its Search.
  assert.equal(workspaceSection("search", true, true), "navigation");
  assert.equal(workspaceSection("search", true, false), "search");
  for (const section of ["board", "working", "prs", "agents", "chat", "navigation"] as const) {
    assert.equal(workspaceSection(section, true, true), section);
    assert.equal(workspaceSection(section, true, false), section);
  }
});

test("without the Multica sidebar the workspace keeps its Inbox", () => {
  assert.equal(workspaceSection("inbox", false, false), "inbox");
  assert.equal(workspaceSection("inbox", false, true), "inbox");
  assert.equal(workspaceSection("search", false, true), "search");
});
