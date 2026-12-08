import assert from "node:assert/strict";
import { test } from "node:test";
import { timeAgo } from "./format.ts";

test("one relative time for every list: just now, minutes, hours, days, then the date", () => {
  const now = Date.parse("2026-12-04T12:00:00Z");
  const ago = (ms: number) => new Date(now - ms).toISOString();
  assert.equal(timeAgo(ago(20_000), { now }), "just now");
  assert.equal(timeAgo(ago(-5_000), { now }), "just now");
  assert.equal(timeAgo(ago(5 * 60_000), { now }), "5m");
  assert.equal(timeAgo(ago(3 * 3_600_000 + 1000), { now }), "3h");
  assert.equal(timeAgo(ago(23 * 3_600_000), { now }), "23h");
  assert.equal(timeAgo(ago(2 * 86_400_000 + 1000), { now }), "2d");
  assert.equal(timeAgo(ago(5 * 60_000), { now, ago: true }), "5m ago");
  assert.equal(timeAgo(ago(10_000), { now, ago: true }), "just now");
  assert.doesNotMatch(timeAgo("2026-09-01T12:00:00Z", { now, ago: true }), /ago/);
  assert.equal(timeAgo("not a date", { now }), "");
});
