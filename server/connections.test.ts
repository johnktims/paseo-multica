import assert from "node:assert/strict";
import { test } from "node:test";
import { connectionArgs, connectionKey, DEFAULT_CONNECTION, currentConnection, logOnce, withConnection } from "./connection.ts";
import { findConnection, withDefault } from "./connections.ts";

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
