import assert from "node:assert/strict";
import { test } from "node:test";
import { hashId, hostColors, HOST_COLOR_KEYS } from "./host-color.ts";

const ids = ["srv_3f9a1c", "srv_b72e04", "srv_c18d55", "srv_0a4410", "srv_e9902b"];

test("a host's colour is stable and does not depend on the order hosts are listed", () => {
  assert.equal(hashId("srv_3f9a1c"), hashId("srv_3f9a1c"));
  const forward = hostColors(ids.slice(0, 3));
  const backward = hostColors([...ids.slice(0, 3)].reverse());
  for (const id of ids.slice(0, 3)) assert.equal(forward.get(id), backward.get(id));
});

test("the first four hosts get four different colours, whatever their ids", () => {
  for (let seed = 0; seed < 50; seed += 1) {
    const four = Array.from({ length: 4 }, (_, index) => `srv_${seed}_${index}`);
    assert.equal(new Set(hostColors(four.slice(0, 2)).values()).size, 2);
    assert.equal(new Set(hostColors(four.slice(0, 3)).values()).size, 3);
    assert.equal(new Set(hostColors(four).values()).size, 4);
  }
});

test("more hosts than colours still all get one", () => {
  const colours = hostColors(ids);
  assert.equal(colours.size, 5);
  for (const key of colours.values()) assert.ok(HOST_COLOR_KEYS.includes(key));
});

test("an override wins, and the other hosts avoid its colour", () => {
  const auto = hostColors(ids.slice(0, 2));
  const first = ids[0];
  const other = auto.get(first) === "accent" ? "statusSuccess" : "accent";
  const colours = hostColors(ids.slice(0, 2), { [first]: other });
  assert.equal(colours.get(first), other);
  assert.notEqual(colours.get(ids[1]), other);
});

test("auto, none, an unknown token and an unknown host fall back to the automatic colour", () => {
  const plain = hostColors(ids.slice(0, 2));
  for (const value of ["auto", "none", "chartreuse", ""]) {
    assert.deepEqual([...hostColors(ids.slice(0, 2), { [ids[0]]: value })], [...plain]);
  }
  assert.deepEqual([...hostColors(ids.slice(0, 2), { srv_gone: "accent" })], [...plain]);
});
