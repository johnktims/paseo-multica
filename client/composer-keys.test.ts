import assert from "node:assert/strict";
import { test } from "node:test";
import { composerKeyAction } from "./composer-keys.ts";

const off = { enterSends: false, modEnter: false };
const on = { enterSends: true, modEnter: false };

test("Enter types a new line unless Enter sends is on", () => {
  assert.equal(composerKeyAction({ key: "Enter" }, off), null);
  assert.equal(composerKeyAction({ key: "Enter" }, on), "send");
});

test("Shift+Enter and Alt+Enter always type a new line", () => {
  assert.equal(composerKeyAction({ key: "Enter", shiftKey: true }, on), null);
  assert.equal(composerKeyAction({ key: "Enter", altKey: true }, on), null);
});

test("Enter never sends while an input method is composing", () => {
  assert.equal(composerKeyAction({ key: "Enter", isComposing: true }, on), null);
  assert.equal(composerKeyAction({ key: "Enter", keyCode: 229 }, on), null);
  assert.equal(composerKeyAction({ key: "Process" }, on), null);
  assert.equal(composerKeyAction({ key: "Enter", metaKey: true, isComposing: true }, { enterSends: false, modEnter: true }), null);
});

test("Mod+Enter is Paseo's send action where the app has actions, so the field leaves it alone", () => {
  assert.equal(composerKeyAction({ key: "Enter", metaKey: true }, off), null);
  assert.equal(composerKeyAction({ key: "Enter", ctrlKey: true }, on), null);
});

test("on apps without actions the field sends on Cmd or Ctrl+Enter itself, with Enter sends on or off", () => {
  for (const enterSends of [false, true]) {
    assert.equal(composerKeyAction({ key: "Enter", metaKey: true }, { enterSends, modEnter: true }), "send");
    assert.equal(composerKeyAction({ key: "Enter", ctrlKey: true }, { enterSends, modEnter: true }), "send");
    assert.equal(composerKeyAction({ key: "Enter", ctrlKey: true, shiftKey: true }, { enterSends, modEnter: true }), null);
  }
});

test("other keys type", () => {
  assert.equal(composerKeyAction({ key: "a" }, on), null);
  assert.equal(composerKeyAction({ key: "a", metaKey: true }, { enterSends: true, modEnter: true }), null);
});
