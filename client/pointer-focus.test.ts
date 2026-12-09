import assert from "node:assert/strict";
import { test } from "node:test";
import { blurAfterPointerPress, isKeyboardPress } from "./pointer-focus.ts";

test("a click lets go of focus, a key press keeps it", () => {
  let blurs = 0;
  const target = { blur: () => blurs++ };
  blurAfterPointerPress({ nativeEvent: { type: "click" }, currentTarget: target });
  assert.equal(blurs, 1);
  blurAfterPointerPress({ nativeEvent: { type: "keydown" }, currentTarget: target });
  assert.equal(blurs, 1);
  assert.equal(isKeyboardPress({ type: "keyup" }), true);
});

test("nothing to blur is fine", () => {
  blurAfterPointerPress(undefined);
  blurAfterPointerPress({ nativeEvent: { type: "click" }, currentTarget: {} });
});
