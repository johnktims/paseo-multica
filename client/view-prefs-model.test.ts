import assert from "node:assert/strict";
import { test } from "node:test";
import { LEGACY_SOURCE, migrateViewSettings, viewSettings } from "../shared/contracts.ts";
import { applyChange, lastTicketSource, prefsFor } from "./view-prefs-model.ts";

const v1 = {
  selection: "project:p1",
  assignees: ["me"],
  categories: ["todo"],
  lastTicket: { issueId: "i1", scope: "project:p1" },
  quickCreateAgentId: "agent-1",
  boardView: "mine",
};

const migrated = () => viewSettings.schema.parse(migrateViewSettings(v1, 1));

test("version 1 settings move under the legacy source; device-wide ones stay", () => {
  const settings = migrated();
  assert.deepEqual(settings.sources[LEGACY_SOURCE], { selection: "project:p1", assignees: ["me"], quickCreateAgentId: "agent-1" });
  assert.deepEqual(settings.categories, ["todo"]);
  assert.equal(settings.boardView, "mine");
  assert.deepEqual(settings.lastTicket, { source: LEGACY_SOURCE, issueId: "i1", scope: "project:p1" });
  assert.deepEqual(settings.hostSelection, { all: true, hosts: [] });
  assert.equal(settings.hostsOff, null);
});

test("empty version 1 settings migrate to the defaults", () => {
  const settings = viewSettings.schema.parse(migrateViewSettings({}, 1));
  assert.equal(prefsFor(settings, "srv_a").selection, "all");
  assert.equal(settings.lastTicket, null);
});

test("every host reads the legacy values until it saves its own", () => {
  const settings = migrated();
  assert.equal(prefsFor(settings, "srv_a").selection, "project:p1");
  const changed = applyChange(settings, "srv_b", { selection: "folder:f2" });
  assert.equal(prefsFor(changed, "srv_b").selection, "folder:f2");
  assert.deepEqual(prefsFor(changed, "srv_b").assignees, ["me"]);
  assert.equal(prefsFor(changed, "srv_a").selection, "project:p1");
});

test("the last ticket remembers its host", () => {
  const changed = applyChange(migrated(), "srv_b", { lastTicket: { issueId: "i9", scope: "all" } });
  assert.deepEqual(changed.lastTicket, { source: "srv_b", issueId: "i9", scope: "all" });
  assert.deepEqual(prefsFor(changed, "srv_b").lastTicket, { issueId: "i9", scope: "all" });
  assert.equal(prefsFor(changed, "srv_a").lastTicket, null);
  assert.equal(lastTicketSource(changed, "srv_a"), "srv_b");
  assert.equal(lastTicketSource(migrated(), "srv_a"), "srv_a");
});

test("device-wide values change everywhere", () => {
  const changed = applyChange(migrated(), "srv_a", { boardView: "working", categories: ["done"] });
  assert.equal(prefsFor(changed, "srv_b").boardView, "working");
  assert.deepEqual(prefsFor(changed, "srv_b").categories, ["done"]);
  assert.equal(changed.sources.srv_a, undefined);
});

test("version 2 settings (assignees may be Everyone) move under the legacy source too", () => {
  const settings = viewSettings.schema.parse(migrateViewSettings({ selection: "folder:f1", assignees: null, boardView: "working" }, 2));
  assert.deepEqual(settings.sources[LEGACY_SOURCE], { selection: "folder:f1", assignees: null, quickCreateAgentId: null });
  assert.equal(settings.boardView, "working");
});

test("the Projects entry starts open: absent in settings saved before it existed, kept when closed", () => {
  assert.equal(viewSettings.schema.parse({}).projectsOpen, true);
  assert.equal(viewSettings.schema.parse(migrateViewSettings({ boardView: "all" }, 2)).projectsOpen, true);
  assert.equal(viewSettings.schema.parse(migrateViewSettings({ boardView: "all", sources: {} }, 3)).projectsOpen, true);
  assert.equal(viewSettings.schema.parse({ projectsOpen: false }).projectsOpen, false);
  assert.equal(viewSettings.schema.parse({ projectsOpen: "nope" }).projectsOpen, true);
});
