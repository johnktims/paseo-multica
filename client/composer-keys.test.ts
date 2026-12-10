import assert from "node:assert/strict";
import { test } from "node:test";
import { composerKeyAction, enterSendsFor, resolveSendKey, sendKeyHint } from "./composer-keys.ts";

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

test("a popup open (the mention suggestions): Enter picks, whichever key sends, and Shift+Enter still types", () => {
  assert.equal(composerKeyAction({ key: "Enter" }, { ...on, popup: true }), "pick");
  assert.equal(composerKeyAction({ key: "Enter" }, { ...off, popup: true }), "pick");
  assert.equal(composerKeyAction({ key: "Enter", shiftKey: true }, { ...on, popup: true }), null);
  assert.equal(composerKeyAction({ key: "Enter", isComposing: true }, { ...on, popup: true }), null);
  assert.equal(composerKeyAction({ key: "Enter", metaKey: true }, { ...on, modEnter: true, popup: true }), "send");
});

test("with Cmd/Ctrl+Enter sending, Enter types a new line (nothing sends it)", () => {
  assert.equal(composerKeyAction({ key: "Enter" }, { enterSends: enterSendsFor("mod-enter"), modEnter: false }), null);
  assert.equal(composerKeyAction({ key: "Enter" }, { enterSends: enterSendsFor("mod-enter"), modEnter: true }), null);
});

test("Follow Paseo and Enter both send on Enter; only Cmd/Ctrl+Enter does not", () => {
  assert.equal(enterSendsFor("paseo"), true);
  assert.equal(enterSendsFor("enter"), true);
  assert.equal(enterSendsFor("mod-enter"), false);
});

test("a stored setting keeps its choice; a device that never chose follows Paseo", () => {
  assert.equal(resolveSendKey({}), "paseo");
  assert.equal(resolveSendKey({ enterSends: true }), "enter", "saved the old switch on");
  assert.equal(resolveSendKey({ enterSends: false }), "mod-enter", "saved the old switch off: keeps Cmd/Ctrl+Enter");
  assert.equal(resolveSendKey({ sendKey: "paseo", enterSends: false }), "paseo", "the new setting wins");
  assert.equal(resolveSendKey({ sendKey: "mod-enter", enterSends: true }), "mod-enter");
});

test("the hint names the key that sends now", () => {
  assert.equal(sendKeyHint("paseo", true), "Enter to send");
  assert.equal(sendKeyHint("enter", false), "Enter to send");
  assert.equal(sendKeyHint("mod-enter", true), "Cmd+Enter to send");
  assert.equal(sendKeyHint("mod-enter", false), "Ctrl+Enter to send");
});
