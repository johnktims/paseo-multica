import assert from "node:assert/strict";
import { test } from "node:test";
import { waitedFor } from "./format.ts";

test("shows how long a reply has waited in minutes, hours, or days", () => {
  const now = Date.parse("2026-12-04T12:00:00Z");
  assert.equal(waitedFor("2026-12-04T11:45:00Z", now), "15m");
  assert.equal(waitedFor("2026-12-04T05:00:00Z", now), "7h");
  assert.equal(waitedFor("2026-12-01T12:00:00Z", now), "3d");
});

test("says how long ago a card was updated, like Multica's footer", async () => {
  const { updatedAgo } = await import("./format.ts");
  const now = Date.parse("2026-12-04T12:00:00Z");
  assert.equal(updatedAgo("2026-12-04T11:59:30Z", now), "just now");
  assert.equal(updatedAgo("2026-12-04T12:00:05Z", now), "just now");
  assert.equal(updatedAgo("2026-12-04T11:55:00Z", now), "5m ago");
  assert.equal(updatedAgo("2026-12-04T09:00:00Z", now), "3h ago");
  assert.equal(updatedAgo("2026-12-02T11:00:00Z", now), "2d ago");
  assert.doesNotMatch(updatedAgo("2026-09-01T12:00:00Z", now), /ago/);
  assert.equal(updatedAgo("not a date", now), "");
});
