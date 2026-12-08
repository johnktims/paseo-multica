import assert from "node:assert/strict";
import { test } from "node:test";
import { KeypressGate, SendGuard } from "./send-guard.ts";

test("a second Cmd/Ctrl+Enter while the first post is in flight sends nothing", () => {
  const guard = new SendGuard();
  const posted: string[] = [];
  const post = (text: string) => guard.start() && posted.push(text);
  post("LGTM");
  post("LGTM");
  assert.deepEqual(posted, ["LGTM"]);
  assert.equal(guard.busy, true);
  guard.finish();
  post("Second thought");
  assert.deepEqual(posted, ["LGTM", "Second thought"]);
});

// One key press can reach a comment box twice in the same task: Paseo's `send` action and the
// field's own key handler (the double post the review found in the PR quick comment).
test("one Mod+Enter press sends once, the next press sends again", () => {
  const pending: (() => void)[] = [];
  const gate = new KeypressGate((reopen) => pending.push(reopen));
  const sent: string[] = [];
  const press = () => gate.claim() && sent.push("LGTM");
  // Both paths of the same press.
  press();
  press();
  assert.deepEqual(sent, ["LGTM"]);
  // The task ends; the next press is a new one.
  pending.splice(0).forEach((reopen) => reopen());
  press();
  assert.deepEqual(sent, ["LGTM", "LGTM"]);
});

test("the gate reopens on its own after the press", async () => {
  const gate = new KeypressGate();
  assert.equal(gate.claim(), true);
  assert.equal(gate.claim(), false);
  await new Promise((resolve) => setTimeout(resolve, 5));
  assert.equal(gate.claim(), true);
});
