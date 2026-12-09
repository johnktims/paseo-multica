import assert from "node:assert/strict";
import { test } from "node:test";
import { CONNECTING_GRACE_MS, FAILURE_TTL_MS, unreachableHosts, unreachableMessage, type DownInput } from "./host-down.ts";

const base = (over: Partial<DownInput>): DownInput => ({
  buttons: [
    { id: "laptop", dot: "ok" },
    { id: "box", dot: "ok" },
  ],
  off: [],
  seen: new Set(["laptop", "box"]),
  notOkSince: new Map(),
  failedAt: new Map(),
  okSince: new Map(),
  now: 100_000,
  ...over,
});

test("an offline host that is on is unreachable", () => {
  assert.deepEqual(unreachableHosts(base({ buttons: [{ id: "laptop", dot: "ok" }, { id: "box", dot: "offline" }] })), ["box"]);
  assert.deepEqual(unreachableHosts(base({ buttons: [{ id: "laptop", dot: "offline" }, { id: "box", dot: "offline" }] })), ["laptop", "box"]);
  assert.deepEqual(unreachableHosts(base({})), []);
});

test("a host turned off shows no banner", () => {
  assert.deepEqual(unreachableHosts(base({ buttons: [{ id: "laptop", dot: "ok" }, { id: "box", dot: "offline" }], off: ["box"] })), []);
});

test("a connecting host counts only after the grace", () => {
  const buttons = [{ id: "laptop", dot: "ok" as const }, { id: "box", dot: "connecting" as const }];
  assert.deepEqual(unreachableHosts(base({ buttons, notOkSince: new Map([["box", 100_000 - CONNECTING_GRACE_MS + 1]]) })), []);
  assert.deepEqual(unreachableHosts(base({ buttons, notOkSince: new Map([["box", 100_000 - CONNECTING_GRACE_MS]]) })), ["box"]);
});

test("an unavailable plugin counts only when it was usable earlier this session", () => {
  const buttons = [{ id: "laptop", dot: "ok" as const }, { id: "box", dot: "unavailable" as const }];
  assert.deepEqual(unreachableHosts(base({ buttons })), ["box"]);
  assert.deepEqual(unreachableHosts(base({ buttons, seen: new Set(["laptop"]) })), []);
});

test("a recent transport failure marks an ok host, until it expires or the host comes back", () => {
  assert.deepEqual(unreachableHosts(base({ failedAt: new Map([["box", 99_000]]) })), ["box"]);
  assert.deepEqual(unreachableHosts(base({ failedAt: new Map([["box", 100_000 - FAILURE_TTL_MS]]) })), []);
  assert.deepEqual(unreachableHosts(base({ failedAt: new Map([["box", 99_000]]), okSince: new Map([["box", 99_500]]) })), []);
});

test("the banner's words", () => {
  assert.equal(unreachableMessage([{ label: "Build box", seen: true }]), "Can't reach Build box. Showing what it last sent.");
  assert.equal(unreachableMessage([{ label: "Build box", seen: false }]), "Can't reach Build box.");
  assert.equal(unreachableMessage([{ label: "Build box", seen: false }, { label: "Laptop", seen: false }]), "Can't reach Build box and Laptop.");
  assert.equal(unreachableMessage([{ label: "A", seen: true }, { label: "B", seen: true }, { label: "C", seen: false }]), "Can't reach A, B and C. Showing what they last sent.");
  assert.equal(unreachableMessage([]), "");
});
