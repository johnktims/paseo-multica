import assert from "node:assert/strict";
import { test } from "node:test";
import { diffView, parseDiff } from "./diff.ts";

const DIFF = [
  "diff --git a/src/app.ts b/src/app.ts",
  "index 1..2 100644",
  "--- a/src/app.ts",
  "+++ b/src/app.ts",
  "@@ -1,3 +1,3 @@",
  " const a = 1;",
  "-const b = 2;",
  "+const b = 3;",
  " const c = 4;",
  "diff --git a/pnpm-lock.yaml b/pnpm-lock.yaml",
  "--- a/pnpm-lock.yaml",
  "+++ b/pnpm-lock.yaml",
  "@@ -1,1 +1,60 @@",
  ...Array.from({ length: 60 }, (_, i) => `+line ${i}`),
].join("\n");

test("parses files with new-side line numbers and drops deleted-line numbers", () => {
  const [app] = parseDiff(DIFF);
  assert.equal(app.path, "src/app.ts");
  assert.deepEqual(app.lines.map((l) => [l.kind, l.no]), [["ctx", null], ["ctx", 1], ["del", null], ["add", 2], ["ctx", 3]]);
});

test("caps noisy lockfiles and reports the cut", () => {
  const view = diffView(DIFF);
  const lock = view.files.find((f) => f.path === "pnpm-lock.yaml")!;
  assert.equal(lock.additions, 60);
  assert.equal(lock.truncated, true);
  assert.ok(lock.lines.length <= 40);
});
