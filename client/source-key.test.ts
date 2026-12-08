import assert from "node:assert/strict";
import { test } from "node:test";
import { recordSource, sourceParams } from "./source-key.ts";

test("a record screen reads the host and connection its params name", () => {
  assert.deepEqual(recordSource({ host: "h2", connection: "ops" }, "h1"), { hostId: "h2", connection: "ops" });
  assert.deepEqual(recordSource({ host: "h2" }, "h1"), { hostId: "h2", connection: null });
});

test("a push or link without a host stays on the screen's host and the connection it names, else the default", () => {
  // A push from the ops connection: never the connection this device last picked for the host.
  assert.deepEqual(recordSource({ connection: "ops" }, "h1"), { hostId: "h1", connection: "ops" });
  assert.deepEqual(recordSource({ connection: "default" }, "h1"), { hostId: "h1", connection: null });
  assert.deepEqual(recordSource({}, "h1"), { hostId: "h1", connection: null });
});

test("params round-trip", () => {
  for (const source of [{ hostId: "h", connection: null }, { hostId: "h", connection: "ops" }]) assert.deepEqual(recordSource(sourceParams(source), "other"), source);
});
