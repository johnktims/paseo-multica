import assert from "node:assert/strict";
import { test } from "node:test";
import { choiceKey, startIndex } from "./choice-keys.ts";

test("choices: arrows move and wrap, Home and End go to the ends, Esc closes (issue #153)", () => {
  assert.deepEqual(choiceKey({ key: "ArrowRight" }, 0, 7), { kind: "move", to: 1 });
  assert.deepEqual(choiceKey({ key: "ArrowDown" }, 6, 7), { kind: "move", to: 0 });
  assert.deepEqual(choiceKey({ key: "ArrowLeft" }, 0, 7), { kind: "move", to: 6 });
  assert.deepEqual(choiceKey({ key: "ArrowUp" }, 3, 7), { kind: "move", to: 2 });
  assert.deepEqual(choiceKey({ key: "Home" }, 3, 7), { kind: "move", to: 0 });
  assert.deepEqual(choiceKey({ key: "End" }, 3, 7), { kind: "move", to: 6 });
  assert.deepEqual(choiceKey({ key: "Escape" }, 3, 7), { kind: "close" });
  // Esc closes even before a list has loaded.
  assert.deepEqual(choiceKey({ key: "Escape" }, 0, 0), { kind: "close" });
  assert.equal(choiceKey({ key: "ArrowDown" }, 0, 0), null);
});

test("choices: numbers pick only where the choices are numbered; other keys and modified keys pass through", () => {
  assert.deepEqual(choiceKey({ key: "3" }, 0, 7, 6), { kind: "pick", index: 2 });
  assert.equal(choiceKey({ key: "7" }, 0, 7, 6), null);
  assert.equal(choiceKey({ key: "3" }, 0, 7), null);
  // Enter and Space reach the focused button; letters (S, A, P, J...) stay shortcuts.
  assert.equal(choiceKey({ key: "Enter" }, 0, 7), null);
  assert.equal(choiceKey({ key: "s" }, 0, 7), null);
  assert.equal(choiceKey({ key: "ArrowDown", metaKey: true }, 0, 7), null);
  assert.equal(choiceKey({ key: "Escape", ctrlKey: true }, 0, 7), null);
});

test("focus starts on the current value, else the first choice", () => {
  assert.equal(startIndex(3), 3);
  assert.equal(startIndex(-1), 0);
});
