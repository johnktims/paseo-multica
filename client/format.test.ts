import assert from "node:assert/strict";
import { test } from "node:test";
import { waitedFor } from "./format.ts";

test("shows how long a reply has waited in minutes, hours, or days", () => {
  const now = Date.parse("2026-12-04T12:00:00Z");
  assert.equal(waitedFor("2026-12-04T11:45:00Z", now), "15m");
  assert.equal(waitedFor("2026-12-04T05:00:00Z", now), "7h");
  assert.equal(waitedFor("2026-12-01T12:00:00Z", now), "3d");
});
