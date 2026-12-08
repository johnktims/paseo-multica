import assert from "node:assert/strict";
import { test } from "node:test";
import { anchorKey, expandAbove, gapAbove, hunkHeader, parsePatch, placeThreads, selectLine, selectedText, splitHunk, splitSuggestions, trimPatch, withSuggestion, type ThreadAnchor } from "./pr-diff.ts";

const PATCH = [
  "diff --git a/src/a.ts b/src/a.ts",
  "index 111..222 100644",
  "--- a/src/a.ts",
  "+++ b/src/a.ts",
  "@@ -10,5 +10,6 @@ function outer() {",
  " keep 10",
  "-old 11",
  "-old 12",
  "+new 11",
  "+new 12",
  "+new 13",
  " keep 13/14",
  " keep 14/15",
  "@@ -30,3 +31,2 @@",
  " ctx 30/31",
  "-gone 31",
  " ctx 32/32",
  "\\ No newline at end of file",
  "diff --git a/added.md b/added.md",
  "new file mode 100644",
  "--- /dev/null",
  "+++ b/added.md",
  "@@ -0,0 +1,2 @@",
  "+# Title",
  "+body",
  "diff --git a/old/name.ts b/new/name.ts",
  "similarity index 100%",
  "rename from old/name.ts",
  "rename to new/name.ts",
  "diff --git a/img.png b/img.png",
  "Binary files a/img.png and b/img.png differ",
  "diff --git a/gone.txt b/gone.txt",
  "deleted file mode 100644",
  "--- a/gone.txt",
  "+++ /dev/null",
  "@@ -1 +0,0 @@",
  "-bye",
  "",
].join("\n");

const files = parsePatch(PATCH);
const a = files[0];

test("parses files, statuses, hunks and both line numbers", () => {
  assert.deepEqual(files.map((f) => [f.path, f.status]), [["src/a.ts", "modified"], ["added.md", "added"], ["new/name.ts", "renamed"], ["img.png", "modified"], ["gone.txt", "deleted"]]);
  assert.equal(files[2].oldPath, "old/name.ts");
  assert.equal(files[3].binary, true);
  assert.equal(a.additions, 3);
  assert.equal(a.deletions, 3);
  assert.equal(a.hunks.length, 2);
  assert.equal(a.hunks[0].section, "function outer() {");
  assert.deepEqual(a.hunks[0].lines.slice(0, 4), [
    { kind: "ctx", old: 10, new: 10, text: "keep 10" },
    { kind: "del", old: 11, new: null, text: "old 11" },
    { kind: "del", old: 12, new: null, text: "old 12" },
    { kind: "add", old: null, new: 11, text: "new 11" },
  ]);
  assert.equal(a.hunks[1].lines.length, 3, "the no-newline marker is not a line");
  assert.deepEqual(files[1].hunks[0].lines.map((l) => l.new), [1, 2]);
  assert.deepEqual(files[4].hunks[0].lines, [{ kind: "del", old: 1, new: null, text: "bye" }]);
  assert.equal(hunkHeader(a.hunks[1]), "@@ -30,3 +31,2 @@");
});

test("trims long files and the whole PR, keeping the counts", () => {
  const { files: trimmed, truncated } = trimPatch(files, 4, 100);
  assert.equal(truncated, true);
  assert.equal(trimmed[0].hunks.length, 1);
  assert.equal(trimmed[0].hunks[0].lines.length, 4);
  assert.equal(trimmed[0].truncated, true);
  assert.equal(trimmed[0].additions, 3);
  const budget = trimPatch(files, 100, 11);
  assert.equal(budget.files[0].truncated, false);
  assert.equal(budget.files[1].hunks.length, 0, "the total budget ran out");
  assert.equal(budget.files[1].truncated, true);
});

const thread = (over: Partial<ThreadAnchor>): ThreadAnchor => ({ id: "t", path: "src/a.ts", line: 11, startLine: null, originalLine: 11, originalStartLine: null, side: "RIGHT", isOutdated: false, ...over });

test("threads sit under their line on the right side, the left side, or above the file when outdated", () => {
  assert.equal(anchorKey(a, thread({})), "RIGHT:11");
  assert.equal(anchorKey(a, thread({ side: "LEFT", line: 12 })), "LEFT:12");
  assert.equal(anchorKey(a, thread({ side: "LEFT", line: 10 })), "LEFT:10", "context lines have a left number too");
  assert.equal(anchorKey(a, thread({ line: 12, side: "LEFT", isOutdated: true })), null);
  assert.equal(anchorKey(a, thread({ line: null })), null);
  assert.equal(anchorKey(a, thread({ line: 25 })), null, "outside the loaded hunks");
  const { inline, detached } = placeThreads(a, [thread({ id: "1" }), thread({ id: "2" }), thread({ id: "3", isOutdated: true, line: null }), thread({ id: "4", path: "other.ts" })]);
  assert.deepEqual(inline.get("RIGHT:11")?.map((t) => t.id), ["1", "2"]);
  assert.deepEqual(detached.map((t) => t.id), ["3"]);
});

test("selection: tap one line, extend to a range in the same hunk and side, tap again to clear", () => {
  let sel = selectLine(null, a, { side: "RIGHT", line: 12 }, false);
  assert.deepEqual(sel, { path: "src/a.ts", side: "RIGHT", start: 12, end: 12 });
  sel = selectLine(sel, a, { side: "RIGHT", line: 10 }, true);
  assert.deepEqual(sel, { path: "src/a.ts", side: "RIGHT", start: 10, end: 12 });
  assert.deepEqual(selectedText(a, sel!), ["keep 10", "new 11", "new 12"]);
  // Another hunk: starts over instead of making a range GitHub would reject.
  assert.deepEqual(selectLine(sel, a, { side: "RIGHT", line: 32 }, true), { path: "src/a.ts", side: "RIGHT", start: 32, end: 32 });
  // Another side: starts over too.
  assert.deepEqual(selectLine(sel, a, { side: "LEFT", line: 11 }, true), { path: "src/a.ts", side: "LEFT", start: 11, end: 11 });
  const single = selectLine(null, a, { side: "LEFT", line: 11 }, false);
  assert.equal(selectLine(single, a, { side: "LEFT", line: 11 }, false), null);
});

test("split view pairs deletions with the additions after them", () => {
  const rows = splitHunk(a.hunks[0]);
  assert.deepEqual(rows.map((r) => [r.left?.old ?? null, r.right?.new ?? null]), [[10, 10], [11, 11], [12, 12], [null, 13], [13, 14], [14, 15]]);
});

test("expanding context above a hunk adds numbered lines and joins hunks when the gap closes", () => {
  assert.deepEqual(gapAbove(a, 0), { start: 1, end: 9 });
  assert.deepEqual(gapAbove(a, 1), { start: 16, end: 30 });
  const grown = expandAbove(a, 0, 7, ["l7", "l8", "l9"]);
  assert.equal(grown.hunks[0].newStart, 7);
  assert.equal(grown.hunks[0].oldStart, 7);
  assert.deepEqual(grown.hunks[0].lines[0], { kind: "ctx", old: 7, new: 7, text: "l7" });
  // In the second hunk the new side is one line ahead.
  const second = expandAbove(a, 1, 29, ["n29", "n30"]);
  assert.deepEqual(second.hunks[1].lines[0], { kind: "ctx", old: 28, new: 29, text: "n29" });
  // Lines that don't reach the hunk are ignored.
  assert.equal(expandAbove(a, 1, 16, ["x"]), a);
  const all = Array.from({ length: 15 }, (_, i) => `g${16 + i}`);
  const joined = expandAbove(a, 1, 16, all);
  assert.equal(joined.hunks.length, 1);
  assert.equal(joined.hunks[0].newLines, 6 + 15 + 2);
  assert.equal(gapAbove(joined, 1), null);
});

test("suggestion blocks: split out of a body, and inserted as a template", () => {
  assert.deepEqual(splitSuggestions("Rename it:\n\n```suggestion\nconst b = 1;\nconst c = 2;\n```\nThanks"), [
    { kind: "text", text: "Rename it:" },
    { kind: "suggestion", lines: ["const b = 1;", "const c = 2;"] },
    { kind: "text", text: "Thanks" },
  ]);
  assert.deepEqual(splitSuggestions("```suggestion\n```"), [{ kind: "suggestion", lines: [] }], "an empty suggestion deletes the lines");
  assert.equal(withSuggestion("", ["x"]), "```suggestion\nx\n```");
  assert.equal(withSuggestion("Try:  \n", ["x", "y"]), "Try:\n\n```suggestion\nx\ny\n```");
});
