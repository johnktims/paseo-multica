import assert from "node:assert/strict";
import { test } from "node:test";
import { ALL_HOSTS, boardHost, hostButtons, sortHostButtons, isSelected, mergeNewestFirst, onlyHost, resolveHosts, toggleHost } from "./host-selection.ts";

const usable = ["a", "b", "c"];

test("a tap shows only that host", () => {
  assert.deepEqual(onlyHost("b"), { all: false, hosts: ["b"] });
  assert.deepEqual(resolveHosts(onlyHost("b"), usable, "a"), ["b"]);
});

test("All shows every usable host, in button order", () => {
  assert.deepEqual(resolveHosts(ALL_HOSTS, usable, "a"), ["a", "b", "c"]);
  assert.ok(isSelected(ALL_HOSTS, "c"));
});

test("a long press adds a host to the selection and takes it out again", () => {
  const two = toggleHost(onlyHost("a"), "c", usable);
  assert.deepEqual(two, { all: false, hosts: ["a", "c"] });
  assert.deepEqual(resolveHosts(two, usable, "a"), ["a", "c"]);
  assert.deepEqual(toggleHost(two, "a", usable), { all: false, hosts: ["c"] });
});

test("a long press on a host while All is on leaves the others", () => {
  assert.deepEqual(toggleHost(ALL_HOSTS, "b", usable), { all: false, hosts: ["a", "c"] });
});

test("the last host can't be taken out", () => {
  const one = onlyHost("a");
  assert.equal(toggleHost(one, "a", usable), one);
});

test("an unusable chosen host drops out, and with none left the Paseo host is shown", () => {
  assert.deepEqual(resolveHosts({ all: false, hosts: ["b", "x"] }, usable, "a"), ["b"]);
  assert.deepEqual(resolveHosts({ all: false, hosts: ["x"] }, usable, "a"), ["a"]);
  assert.deepEqual(resolveHosts(ALL_HOSTS, [], "a"), ["a"]);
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
