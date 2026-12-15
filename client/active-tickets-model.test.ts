import { strict as assert } from "node:assert";
import { test } from "node:test";
import { nextActive, promoteActive } from "./active-tickets-model.ts";

const ticket = (issueId: string, source = "host") => ({ issueId, source, identifier: issueId, title: issueId, at: "2026-01-01" });

test("Active starts empty, caps at five distinct tickets, and promotes by source and issue", () => {
  assert.equal(nextActive([], ticket("a"), null, 1), undefined);
  const five = ["a", "b", "c", "d", "e"].map((id) => ticket(id)).reduce(promoteActive, []);
  assert.deepEqual(five.map((item) => item.issueId), ["e", "d", "c", "b", "a"]);
  const six = promoteActive(five, ticket("a", "host/other"));
  assert.deepEqual(six, [ticket("a", "host/other"), ...five.slice(0, 4)]);
  const withDuplicates = promoteActive(six, ticket("e", "second"));
  assert.deepEqual(promoteActive(withDuplicates, ticket("e")), [ticket("e"), ...withDuplicates.filter((item) => item.issueId !== "e" || item.source !== "host")]);
});

test("a preview resumes from the last active ticket without reordering the rotation", () => {
  const a = ticket("a");
  const b = ticket("a", "host/other");
  const preview = ticket("new", "second");
  const queue = [a, b];
  assert.equal(nextActive(queue, preview, a, 1), b);
  assert.equal(nextActive(queue, b, a, 1), a);
  assert.equal(nextActive(queue, a, b, -1), b);
  assert.deepEqual(queue, [a, b]);
  assert.equal(nextActive([a], a, a, 1), undefined);
});
