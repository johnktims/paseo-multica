import assert from "node:assert/strict";
import { test } from "node:test";
import { connectionHint, newConnection, PROFILE_DEFAULT } from "./connection-model.ts";
import { pickConnection } from "./host-selection.ts";
import { parseSourceKey, sourceKey } from "./source-key.ts";

const ops = { id: "operations", label: "Operations", profile: "ops", workspaceId: null };

test("a new connection needs a name and a profile or workspace, and gets a unique id", () => {
  assert.equal(newConnection("", "ops", PROFILE_DEFAULT, []), null);
  assert.equal(newConnection("Plain", "", PROFILE_DEFAULT, []), null);
  assert.deepEqual(newConnection(" Operations ", " ops ", PROFILE_DEFAULT, []), ops);
  // The same profile and workspace twice is refused; another workspace of it is fine.
  assert.equal(newConnection("Again", "ops", PROFILE_DEFAULT, [ops]), null);
  assert.deepEqual(newConnection("Operations", "ops", "ws-2", [ops]), { id: "operations-2", label: "Operations", profile: "ops", workspaceId: "ws-2" });
  // "default" is the default connection's id.
  assert.equal(newConnection("Default", "", "ws-3", [])?.id, "default-2");
});

test("hints name the profile and workspace", () => {
  assert.equal(connectionHint(ops, new Map()), "Profile ops · its default workspace");
  assert.equal(connectionHint({ ...ops, profile: null, workspaceId: "ws-2" }, new Map([["ws-2", "Staging"]])), "Default login · Workspace Staging");
});

test("the chosen connection holds while the host still has it", () => {
  const list = [{ id: "default", label: "Default" }, { id: "operations", label: "Operations" }];
  assert.equal(pickConnection(undefined, list), null);
  assert.equal(pickConnection("", list), null);
  assert.equal(pickConnection("default", list), null);
  assert.equal(pickConnection("operations", list), "operations");
  // Not known yet: keep the choice. Removed on the host: back to the default.
  assert.equal(pickConnection("operations", null), "operations");
  assert.equal(pickConnection("gone", list), null);
});

test("source keys tell connections apart and parse back", () => {
  assert.equal(sourceKey({ hostId: "srv_a", connection: null }), "srv_a");
  assert.equal(sourceKey({ hostId: "srv_a", connection: "default" }), "srv_a");
  assert.equal(sourceKey({ hostId: "srv_a", connection: "operations" }), "srv_a/operations");
  assert.deepEqual(parseSourceKey("srv_a/operations"), { hostId: "srv_a", connection: "operations" });
  assert.deepEqual(parseSourceKey("srv_a"), { hostId: "srv_a", connection: null });
});
