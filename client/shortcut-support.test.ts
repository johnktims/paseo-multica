import assert from "node:assert/strict";
import { test } from "node:test";
import { detectShortcutSupport } from "./shortcut-support.ts";

const fn = () => {};
const newApp = { addAction: fn, addKeybinding: fn, addCommandCenterItem: fn };
const newSdk = { useActionScope: fn, useActionHandler: fn };
const newUi = { Shortcut: fn };

test("an app newer than 0.19.2 gets actions, Command Center rows and key hints", () => {
  assert.deepEqual(detectShortcutSupport(newApp, newSdk, newUi), { actions: true, commandCenter: true, hints: true });
});

test("Paseo 0.18.2–0.19.2 (no addAction, no hooks, no Shortcut) gets nothing", () => {
  const oldApp = { addCommandCenterItem: fn };
  assert.deepEqual(detectShortcutSupport(oldApp, {}, {}), { actions: false, commandCenter: false, hints: false });
});

test("missing hooks turn everything off, even with addAction", () => {
  assert.equal(detectShortcutSupport(newApp, { useActionScope: fn }, newUi).actions, false);
  assert.equal(detectShortcutSupport(newApp, {}, newUi).hints, false);
});

test("missing addKeybinding turns everything off", () => {
  assert.equal(detectShortcutSupport({ addAction: fn }, newSdk, newUi).actions, false);
});

test("a memo or forwardRef Shortcut counts as a component; no Shortcut only drops the hints", () => {
  assert.equal(detectShortcutSupport(newApp, newSdk, { Shortcut: { $$typeof: Symbol.for("react.memo") } }).hints, true);
  assert.deepEqual(detectShortcutSupport(newApp, newSdk, {}), { actions: true, commandCenter: true, hints: false });
});
