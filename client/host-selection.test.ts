import assert from "node:assert/strict";
import { test } from "node:test";
import { boardHost, hostButtons, hostsOff, sortHostButtons, mergeNewestFirst, onlyHost, resolveHosts, toggleHost } from "./host-selection.ts";

const usable = ["a", "b", "c"];

test("a tap turns a host off and on again", () => {
  assert.deepEqual(toggleHost([], "b", usable), ["b"]);
  assert.deepEqual(toggleHost(["b"], "b", usable), []);
  assert.deepEqual(resolveHosts(["b"], usable, "a"), ["a", "c"]);
});

test("the last host that is on can't be turned off", () => {
  assert.equal(toggleHost(["a", "b"], "c", usable), null);
  assert.deepEqual(toggleHost(["a", "b"], "a", usable), ["b"]);
});

test("an unusable host being on doesn't count as the last one", () => {
  assert.equal(toggleHost(["b"], "a", ["a", "b"]), null);
  assert.deepEqual(toggleHost([], "a", ["a", "b"]), ["a"]);
});

test("a long press shows only that host, and again turns all on", () => {
  const known = ["a", "b", "c", "x"];
  assert.deepEqual(onlyHost([], "b", known, usable), ["a", "c", "x"]);
  assert.deepEqual(resolveHosts(["a", "c", "x"], usable, "a"), ["b"]);
  assert.deepEqual(onlyHost(["a", "c", "x"], "b", known, usable), []);
  assert.deepEqual(onlyHost(["a"], "b", known, usable), ["a", "c", "x"]);
});

test("a host added later is on; an unusable one keeps its state and shows nothing", () => {
  assert.deepEqual(resolveHosts(["a"], ["a", "b", "new"], "a"), ["b", "new"]);
  assert.deepEqual(resolveHosts(["c"], ["a", "b"], "a"), ["a", "b"]);
  assert.deepEqual(toggleHost(["c"], "a", ["a", "b"]), ["c", "a"]);
});

test("with every chosen host unusable, the Paseo host is shown", () => {
  assert.deepEqual(resolveHosts(["a", "b"], ["a", "b"], "a"), ["a"]);
});

test("the old selection carries over: All turns nothing off, a list turns the others off", () => {
  const known = ["a", "b", "c"];
  assert.deepEqual(hostsOff(null, { all: true, hosts: [] }, known), []);
  assert.deepEqual(hostsOff(null, { all: false, hosts: ["b"] }, known), ["a", "c"]);
  assert.deepEqual(hostsOff(null, { all: false, hosts: ["a", "c"] }, known), ["b"]);
  // Once the new list is saved, the old selection is ignored.
  assert.deepEqual(hostsOff(["c"], { all: false, hosts: ["b"] }, known), ["c"]);
  assert.deepEqual(hostsOff([], { all: false, hosts: ["b"] }, known), []);
});

test("the board keeps the remembered host while it is shown", () => {
  assert.equal(boardHost(["a", "b"], "b"), "b");
  assert.equal(boardHost(["a", "c"], "b"), "a");
  assert.equal(boardHost(["c"], null), "c");
});

test("host buttons say why a host can't be used", () => {
  const buttons = hostButtons(
    [
      { serverId: "a", label: "Laptop", status: "online" },
      { serverId: "b", label: "Build box", status: "online" },
      { serverId: "c", label: "Old box", status: "offline" },
      { serverId: "d", label: "Starting", status: "connecting" },
    ],
    (id) => (id === "b" ? 2 : null),
    "a",
  );
  assert.deepEqual(
    buttons.map((button) => [button.id, button.usable, button.dot]),
    [
      ["a", true, "ok"],
      ["b", true, "ok"],
      ["c", false, "offline"],
      ["d", false, "connecting"],
    ],
  );
  const missing = hostButtons([{ serverId: "e", label: "Bare", status: "online" }], () => null, "a")[0];
  assert.equal(missing.usable, false);
  assert.equal(missing.dot, "unavailable");
  assert.match(missing.reason ?? "", /Multica isn't available on Bare/);
});

test("a host on an older link protocol is disabled with the reason, not used", () => {
  const [old, current, newer] = hostButtons(
    [
      { serverId: "o", label: "Old box", status: "online" },
      { serverId: "c", label: "Current", status: "online" },
      { serverId: "n", label: "Newer", status: "online" },
    ],
    (id) => ({ o: 1, c: 2, n: 3 })[id] ?? null,
    "x",
  );
  assert.equal(old!.usable, false);
  assert.equal(old!.dot, "unavailable");
  assert.match(old!.reason ?? "", /older multica plugin/);
  assert.equal(current!.usable, true);
  assert.equal(newer!.usable, true);
});

test("merged lists are newest first, tagged with their host", () => {
  const merged = mergeNewestFirst(
    [
      { hostId: "a", items: [{ id: 1, at: "2026-01-03" }, { id: 2, at: "2026-01-01" }] },
      { hostId: "b", items: [{ id: 3, at: "2026-01-02" }, { id: 4, at: "2026-01-03" }] },
    ],
    (item) => item.at,
  );
  assert.deepEqual(
    merged.map((row) => [row.hostId, row.item.id]),
    [
      ["a", 1],
      ["b", 4],
      ["b", 3],
      ["a", 2],
    ],
  );
});

test("usable hosts come first, offline ones last, Paseo's order kept within a group", () => {
  const sorted = sortHostButtons(
    hostButtons(
      [
        { serverId: "off", label: "Off", status: "offline" },
        { serverId: "bare", label: "Bare", status: "online" },
        { serverId: "b", label: "B", status: "online" },
        { serverId: "start", label: "Starting", status: "connecting" },
        { serverId: "a", label: "A", status: "online" },
      ],
      (id) => (id === "a" || id === "b" ? 2 : null),
      "a",
    ),
  );
  assert.deepEqual(sorted.map((button) => button.id), ["b", "a", "start", "bare", "off"]);
});
