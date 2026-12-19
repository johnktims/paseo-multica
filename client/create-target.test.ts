import assert from "node:assert/strict";
import { test } from "node:test";
import { carryAssignee, carryByName, carryNote, defaultTarget, needsTargetField, targetOptions } from "./create-target.ts";

const button = (id: string, label: string, over: object = {}) => ({ id, label, usable: true, reason: null, dot: "ok" as const, ...over });
const input = (buttons: ReturnType<typeof button>[], connections: Record<string, { id: string; label: string }[]> = {}, protocols: Record<string, number | null> = {}) => ({
  buttons,
  connections: (hostId: string) => connections[hostId] ?? [],
  protocolOf: (hostId: string) => protocols[hostId] ?? 2,
});

test("one host with one connection offers one place and no field", () => {
  const options = targetOptions(input([button("a", "Laptop")], { a: [{ id: "default", label: "Lumen" }] }));
  assert.equal(options.length, 1);
  assert.equal(needsTargetField(options), false);
});

test("every host and each of its connections is a place, shown or not", () => {
  const options = targetOptions(
    input([button("a", "Laptop"), button("b", "Build box")], { a: [{ id: "default", label: "Lumen" }, { id: "ops", label: "Operations" }], b: [{ id: "default", label: "Ops" }] }),
  );
  assert.deepEqual(options.map((option) => [option.key, option.hostLabel, option.connectionLabel]), [
    ["a", "Laptop", "Lumen"],
    ["a/ops", "Laptop", "Operations"],
    ["b", "Build box", null],
  ]);
  assert.equal(needsTargetField(options), true);
});

test("an unreachable host is listed disabled with its reason; an older plugin still takes the default one", () => {
  const options = targetOptions(
    input(
      [button("a", "Laptop"), button("b", "Build box", { usable: false, reason: "Build box is offline.", dot: "offline" }), button("c", "Old box", { usable: false, reason: "older", dot: "unavailable" })],
      { a: [{ id: "default", label: "Lumen" }] },
      { b: null, c: 1 },
    ),
  );
  const byHost = Object.fromEntries(options.map((option) => [option.source.hostId, option]));
  assert.equal(byHost.b!.disabled, true);
  assert.equal(byHost.b!.reason, "Build box is offline.");
  assert.equal(byHost.c!.disabled, false);
  assert.equal(byHost.c!.older, true);
});

test("the form starts on where it was opened from, else the last used, else the first usable", () => {
  const options = targetOptions(input([button("a", "Laptop"), button("b", "Build box", { usable: false, reason: "x", dot: "offline" }), button("c", "Third")]));
  assert.equal(defaultTarget(options, { hostId: "c", connection: null }, "a"), "c");
  assert.equal(defaultTarget(options, null, "c"), "c");
  assert.equal(defaultTarget(options, null, "b"), "a");
  assert.equal(defaultTarget(options, { hostId: "b", connection: null }, null), "a");
  assert.equal(defaultTarget(options, { hostId: "c", connection: "gone" }, null), "c");
});

test("a project or assignee carries over only when the same name exists", () => {
  const choices = [{ id: "p9", name: "Checkout revamp" }, { id: "p8", name: "Android app" }];
  assert.equal(carryByName("checkout REVAMP ", choices), "p9");
  assert.equal(carryByName("Status page", choices), null);
  assert.equal(carryByName(null, choices), null);
});

test("the note names what was cleared", () => {
  assert.equal(carryNote("Build box", []), null);
  assert.equal(carryNote("Build box", [{ field: "project", name: "Status page" }]), 'Build box has no project "Status page", so it was cleared.');
  assert.equal(carryNote("Build box", [{ field: "project", name: "A" }, { field: "assignee", name: "Builder" }]), 'Build box has no project "A" and assignee "Builder", so they were cleared.');
});

test("a grouped Local assignee carries across connections by provider and model name", () => {
  const previous = { id: "old-opus", group: "Claude", name: "Opus" };
  const grouped = { id: "new-opus", group: " claude ", name: "OPUS" };
  const ungrouped = { id: "agent", name: "Opus" };
  const differentProvider = { id: "different", group: "Other", name: "Opus" };
  assert.equal(carryAssignee(previous, [ungrouped, differentProvider, grouped]), grouped.id);
  assert.equal(carryAssignee(previous, [ungrouped, differentProvider]), null);
  assert.equal(carryAssignee(ungrouped, [grouped, ungrouped]), ungrouped.id);
});
