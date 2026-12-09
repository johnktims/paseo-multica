import assert from "node:assert/strict";
import { test } from "node:test";
import { hostErrorMessage, isOfflineError } from "./host-error.ts";

test("a transport error reads as a host that can't be reached", () => {
  assert.equal(hostErrorMessage("Transport not connected", "Build box"), "Can't reach Build box. Showing what it last sent.");
  assert.equal(hostErrorMessage("connect ECONNREFUSED 127.0.0.1:6800"), "Can't reach the host. Showing what it last sent.");
});

test("other errors keep their own message", () => {
  assert.equal(hostErrorMessage("issue not found", "Laptop"), "issue not found");
  assert.equal(isOfflineError("Request failed: 500"), false);
});
