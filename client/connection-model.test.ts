import assert from "node:assert/strict";
import { test } from "node:test";
import { connectionHint, localConnection, newConnection, PROFILE_DEFAULT } from "./connection-model.ts";
import { pickConnection } from "./host-selection.ts";
import { parseSourceKey, sourceKey } from "./source-key.ts";

const ops = { id: "operations-a1b2", label: "Operations", profile: "ops", workspaceId: null };
const fixed = (...values: string[]) => () => values.shift() ?? "zzzz";

test("a new connection needs a name and a profile or workspace, and gets a unique id", () => {
  assert.equal(newConnection("", "ops", PROFILE_DEFAULT, []), null);
  assert.equal(newConnection("Plain", "", PROFILE_DEFAULT, []), null);
  assert.deepEqual(newConnection(" Operations ", " ops ", PROFILE_DEFAULT, [], fixed("a1b2")), ops);
  // The same profile and workspace twice is refused; another workspace of it is fine.
  assert.equal(newConnection("Again", "ops", PROFILE_DEFAULT, [ops]), null);
  // A suffix already taken is drawn again.
  assert.deepEqual(newConnection("Operations", "ops", "ws-2", [ops], fixed("a1b2", "c3d4")), { id: "operations-c3d4", label: "Operations", profile: "ops", workspaceId: "ws-2" });
  assert.match(newConnection("Default", "", "ws-3", [])?.id ?? "", /^default-[a-z0-9]{4}$/);
});

test("removing a connection and adding one with the same name gives a new id", () => {
  const first = newConnection("Ops", "ops", PROFILE_DEFAULT, [])!;
  const second = newConnection("Ops", "ops", PROFILE_DEFAULT, [])!;
  assert.match(first.id, /^ops-[a-z0-9]{4}$/);
  assert.notEqual(first.id, second.id);
});

test("hints name the profile and workspace", () => {
  assert.equal(connectionHint(ops, new Map()), "Profile ops · its default workspace");
  assert.equal(connectionHint({ ...ops, profile: null, workspaceId: "ws-2" }, new Map([["ws-2", "Staging"]])), "Default login · Workspace Staging");
});

test("the chosen connection holds while the host still has it", () => {
  const list = [{ id: "default", label: "Default" }, { id: "operations-a1b2", label: "Operations" }];
  assert.equal(pickConnection(undefined, list), null);
  assert.equal(pickConnection("", list), null);
  assert.equal(pickConnection("default", list), null);
  assert.equal(pickConnection("operations-a1b2", list), "operations-a1b2");
  // Not known yet: keep the choice. Removed on the host: back to the default.
  assert.equal(pickConnection("operations-a1b2", null), "operations-a1b2");
  assert.equal(pickConnection("gone", list), null);
});

test("source keys tell connections apart and parse back", () => {
  assert.equal(sourceKey({ hostId: "srv_a", connection: null }), "srv_a");
  assert.equal(sourceKey({ hostId: "srv_a", connection: "default" }), "srv_a");
  assert.equal(sourceKey({ hostId: "srv_a", connection: "operations" }), "srv_a/operations");
  assert.deepEqual(parseSourceKey("srv_a/operations"), { hostId: "srv_a", connection: "operations" });
  assert.deepEqual(parseSourceKey("srv_a"), { hostId: "srv_a", connection: null });
});

test("the local (Paseo) connection: one per host, described as such", () => {
  const local = localConnection([]);
  assert.deepEqual(local, { id: "paseo", label: "Local", profile: null, workspaceId: null, type: "paseo" });
  assert.equal(localConnection([local!]), null);
  assert.match(connectionHint(local!, new Map()), /^Local \(Paseo\)/);
  // A Multica connection added beside it still needs a profile or a workspace.
  assert.equal(newConnection("Ops", "", "", [local!]), null);
});
