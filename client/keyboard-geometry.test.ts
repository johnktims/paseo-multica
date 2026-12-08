import assert from "node:assert/strict";
import { test } from "node:test";
import { keyboardOverlap, keyboardTop, revealDelta } from "./keyboard-geometry.ts";

test("keyboardTop uses the event's screenY", () => {
  assert.equal(keyboardTop({ screenY: 508, height: 336 }, 844), 508);
});

test("keyboardTop falls back to window height minus keyboard height", () => {
  assert.equal(keyboardTop({ screenY: 0, height: 300 }, 800), 500);
});

test("keyboardTop is null when the keyboard is hidden", () => {
  assert.equal(keyboardTop(null, 844), null);
  assert.equal(keyboardTop({ screenY: 844, height: 0 }, 844), null);
  // iOS: the end frame of a hiding keyboard starts at the bottom of the screen.
  assert.equal(keyboardTop({ screenY: 844, height: 336 }, 844), null);
  assert.equal(keyboardTop({ screenY: 0, height: 900 }, 844), null);
});

test("keyboardOverlap is how much of the view the keyboard covers", () => {
  assert.equal(keyboardOverlap(844, 508), 336);
  // A view that ends above the keyboard (a tab bar below it, or the host already lifted it).
  assert.equal(keyboardOverlap(500, 508), 0);
  // Part of the view is under a home indicator the keyboard also covers.
  assert.equal(keyboardOverlap(810, 508), 302);
});

test("keyboardOverlap is zero without a keyboard or a measurement", () => {
  assert.equal(keyboardOverlap(844, null), 0);
  assert.equal(keyboardOverlap(null, 508), 0);
});

const viewport = { viewportTop: 100, viewportBottom: 800 };

test("revealDelta scrolls an input under the keyboard up above it", () => {
  assert.equal(revealDelta({ ...viewport, targetTop: 600, targetBottom: 640, keyboardTop: 500 }), 152);
});

test("revealDelta leaves a visible input alone", () => {
  assert.equal(revealDelta({ ...viewport, targetTop: 300, targetBottom: 340, keyboardTop: 500 }), 0);
  assert.equal(revealDelta({ ...viewport, targetTop: 300, targetBottom: 340, keyboardTop: null }), 0);
});

test("revealDelta uses the scroll view's own bottom when it ends above the keyboard", () => {
  // A docked composer sits between the scroll view and the keyboard.
  assert.equal(revealDelta({ viewportTop: 100, viewportBottom: 400, targetTop: 390, targetBottom: 430, keyboardTop: 500 }), 42);
});

test("revealDelta scrolls back down to an input above the viewport", () => {
  assert.equal(revealDelta({ ...viewport, targetTop: 40, targetBottom: 80, keyboardTop: 500 }), -72);
});

test("revealDelta keeps the bottom of an input taller than the visible area", () => {
  assert.equal(revealDelta({ ...viewport, targetTop: 50, targetBottom: 700, keyboardTop: 500 }), 212);
});

test("revealDelta does nothing when the keyboard covers the whole viewport", () => {
  assert.equal(revealDelta({ ...viewport, targetTop: 600, targetBottom: 640, keyboardTop: 90 }), 0);
});
