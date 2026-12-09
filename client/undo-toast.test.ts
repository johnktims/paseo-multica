import assert from "node:assert/strict";
import { test } from "node:test";
import { currentUndoToast, dismissUndoToast, showUndoToast, UNDO_TOAST_MS } from "./undo-toast.ts";

test("the undo toast is shared on globalThis, so another host's copy of the module sees it", () => {
  let undone = 0;
  showUndoToast("Archived LUM-1.", () => undone++, 1_000);
  const shared = (globalThis as unknown as Record<symbol, { current: { text: string; undo(): void } | null }>)[Symbol.for("paseo-multica.undo-toast.v1")];
  assert.equal(shared?.current?.text, "Archived LUM-1.");
  assert.equal(currentUndoToast(1_000 + UNDO_TOAST_MS - 1)?.text, "Archived LUM-1.");
  currentUndoToast(1_001)?.undo();
  assert.equal(undone, 1, "Undo runs the original host's call");
  assert.equal(currentUndoToast(1_000 + UNDO_TOAST_MS), null, "gone after ten seconds");
  dismissUndoToast();
  assert.equal(currentUndoToast(1_001), null);
});
