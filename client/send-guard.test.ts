import assert from "node:assert/strict";
import { test } from "node:test";
import { SendGuard } from "./send-guard.ts";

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
