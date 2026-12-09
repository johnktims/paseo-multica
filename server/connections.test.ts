import assert from "node:assert/strict";
import { test } from "node:test";
import { connectionArgs, connectionKey, DEFAULT_CONNECTION, currentConnection, logOnce, withConnection } from "./connection.ts";
import { defaultConnection, findConnection, resetDefaultConnection, withDefault } from "./connections.ts";
import { stubPaseo } from "./paseo-fixtures.ts";

const ops = { id: "ops", label: "Operations", profile: "ops", workspaceId: null };
const staging = { id: "staging", label: "Staging", profile: null, workspaceId: "ws-2" };

test("the default connection comes first and can't be replaced", () => {
  assert.deepEqual(withDefault([ops, { ...staging, id: "default" }]).map((item) => item.id), ["default", "ops"]);
  assert.equal(findConnection([ops], null), DEFAULT_CONNECTION);
  assert.equal(findConnection([ops], "default"), DEFAULT_CONNECTION);
  assert.equal(findConnection([ops], "ops"), ops);
  assert.throws(() => findConnection([ops], "gone"), /isn't set up/);
});

test("CLI flags follow the current connection", async () => {
  assert.deepEqual(connectionArgs(), []);
  assert.deepEqual(connectionArgs(ops), ["--profile", "ops"]);
  assert.deepEqual(connectionArgs(staging), ["--workspace-id", "ws-2"]);
  assert.deepEqual(connectionArgs({ ...ops, workspaceId: "ws-3" }), ["--profile", "ops", "--workspace-id", "ws-3"]);
  // The connection survives awaits inside it, and doesn't leak out.
  const seen = await withConnection(ops, async () => {
    await new Promise((done) => setTimeout(done, 5));
    return currentConnection().id;
  });
  assert.equal(seen, "ops");
  assert.equal(currentConnection().id, "default");
  // Editing a connection changes its cache key.
  assert.notEqual(connectionKey(ops), connectionKey({ ...ops, profile: "other" }));
});

test("a failure is logged once per connection, naming it, even while another connection is healthy", () => {
  const lines: string[] = [];
  const report = logOnce("task snapshot unavailable", (line) => lines.push(line));
  const ops = { id: "ops", label: "Operations", profile: "ops", workspaceId: null };
  for (let poll = 0; poll < 3; poll++) {
    withConnection(ops, () => report.fail("502 Bad Gateway"));
    withConnection(DEFAULT_CONNECTION, () => report.ok());
  }
  assert.deepEqual(lines, ["[multica] task snapshot unavailable (Operations): 502 Bad Gateway"]);
  withConnection(DEFAULT_CONNECTION, () => report.fail("timeout"));
  withConnection(ops, () => report.ok());
  withConnection(ops, () => report.fail("502 Bad Gateway"));
  assert.deepEqual(lines.slice(1), ["[multica] task snapshot unavailable: timeout", "[multica] task snapshot unavailable (Operations): 502 Bad Gateway"]);
});

test("a host without Multica gets the local connection as its default, where its Paseo can serve it", () => {
  const paseo = stubPaseo();
  let checks = 0;
  const missing = () => (checks++, false);
  resetDefaultConnection();
  const local = defaultConnection(paseo, missing, 0);
  assert.equal(local.type, "paseo");
  assert.equal(local.label, "Local");
  // Checked once per 30 s, then again.
  defaultConnection(paseo, missing, 10_000);
  assert.equal(checks, 1);
  assert.equal(defaultConnection(paseo, () => true, 40_000), DEFAULT_CONNECTION);
  resetDefaultConnection();
  // A Paseo that can't list its workspaces keeps the Multica default (and its setup message).
  assert.equal(defaultConnection({}, missing, 0), DEFAULT_CONNECTION);
  resetDefaultConnection();
  // A saved "Local" is the default then: not listed twice, and a device that picked it keeps it.
  const saved = { id: "paseo", label: "Local", profile: null, workspaceId: null, type: "paseo" as const };
  assert.deepEqual(withDefault([saved, ops], local).map((item) => item.id), ["default", "ops"]);
  assert.equal(findConnection(withDefault([saved], local), "paseo", local), local);
  // With Multica installed, a saved Local connection is its own entry.
  assert.deepEqual(withDefault([saved], DEFAULT_CONNECTION).map((item) => item.id), ["default", "paseo"]);
});
