import assert from "node:assert/strict";
import { test } from "node:test";
import type { ReviewThread } from "../shared/contracts.ts";
import { parsePatch } from "../shared/pr-diff.ts";
import { INITIAL_REVIEW, composerLabel, pendingCount, reviewReducer, savingReview, type ReviewState } from "./pr-review-state.ts";
import { anchorIndex, anchorOf, buildRows, fileIndex, longestLine, setViewed, viewedKey } from "./pr-rows.ts";

const [file, other] = parsePatch(
  [
    "diff --git a/src/a.ts b/src/a.ts",
    "--- a/src/a.ts",
    "+++ b/src/a.ts",
    "@@ -1,3 +1,4 @@",
    " one",
    "-two",
    "+TWO",
    "+2.5",
    " three",
    "@@ -10,2 +11,2 @@",
    " ten",
    " eleven",
    "diff --git a/b.md b/b.md",
    "--- a/b.md",
    "+++ b/b.md",
    "@@ -1 +1 @@",
    "-x",
    "+y",
    "",
  ].join("\n"),
);

const thread = (id: string, over: Partial<ReviewThread> = {}): ReviewThread => ({
  id, path: "src/a.ts", line: 2, startLine: null, originalLine: 2, originalStartLine: null, side: "RIGHT", isResolved: false, isOutdated: false,
  canReply: true, canResolve: true, canUnresolve: false, comments: [], ...over,
});

test("rows: file headers, hunks with their hidden gap, lines, threads under their line, outdated above", () => {
  const rows = buildRows([file, other], [thread("a"), thread("b", { side: "LEFT", line: 2 }), thread("old", { isOutdated: true, line: null })], { collapsed: new Set(), viewed: new Set(["b.md"]), split: false });
  assert.deepEqual(rows.map((r) => r.type), ["file", "detached", "hunk", "line", "line", "threads", "line", "threads", "line", "line", "hunk", "line", "line", "file", "hunk", "line", "line"]);
  const threads = rows.filter((r) => r.type === "threads");
  assert.deepEqual(threads.map((r) => (r.type === "threads" ? r.threads.map((t) => t.id) : [])), [["b"], ["a"]]);
  const hunks = rows.filter((r) => r.type === "hunk");
  assert.deepEqual(hunks.map((r) => (r.type === "hunk" ? r.gap : null)), [null, { start: 5, end: 10 }, null]);
  const header = rows.find((r) => r.type === "file" && r.path === "b.md");
  assert.equal(header?.type === "file" && header.viewed, true);
  assert.equal(new Set(rows.map((r) => r.key)).size, rows.length, "keys are unique");
  assert.equal(fileIndex(rows).get("b.md"), 13);
});

test("rows: collapsed files show only their header; split view pairs lines and keeps threads", () => {
  const collapsed = buildRows([file, other], [], { collapsed: new Set(["src/a.ts"]), viewed: new Set(), split: false });
  assert.deepEqual(collapsed.map((r) => r.type), ["file", "file", "hunk", "line", "line"]);
  const split = buildRows([file], [thread("a", { line: 3 })], { collapsed: new Set(), viewed: new Set(), split: true });
  assert.deepEqual(split.map((r) => r.type), ["file", "hunk", "split", "split", "split", "threads", "split", "hunk", "split", "split"]);
  assert.equal(longestLine([file, other]), 6);
});

test("viewed files are kept per head commit, newest PRs only", () => {
  const key = viewedKey("o/r", 1, "abc");
  let all = setViewed({}, key, "a.ts", true);
  all = setViewed(all, key, "b.ts", true);
  all = setViewed(all, key, "a.ts", false);
  assert.deepEqual(all, { "o/r#1@abc": ["b.ts"] });
  for (let i = 0; i < 5; i++) all = setViewed(all, `k${i}`, "x", true, 3);
  assert.deepEqual(Object.keys(all), ["k2", "k3", "k4"]);
});

const run = (...actions: Parameters<typeof reviewReducer>[1][]): ReviewState => actions.reduce(reviewReducer, INITIAL_REVIEW);

test("review session: tap a line, long-press then tap for a range, shift-click, cancel", () => {
  let state = run({ type: "tap", file, side: "RIGHT", line: 2, shift: false });
  assert.deepEqual(state.composer, { kind: "line", selection: { path: "src/a.ts", side: "RIGHT", start: 2, end: 2 } });
  state = run({ type: "longPress", file, side: "RIGHT", line: 1 }, { type: "tap", file, side: "RIGHT", line: 3, shift: false });
  assert.deepEqual(state.selection, { path: "src/a.ts", side: "RIGHT", start: 1, end: 3 });
  assert.equal(state.extending, false);
  state = run({ type: "tap", file, side: "RIGHT", line: 4, shift: false }, { type: "tap", file, side: "RIGHT", line: 2, shift: true });
  assert.deepEqual(state.selection, { path: "src/a.ts", side: "RIGHT", start: 2, end: 4 });
  assert.equal(composerLabel(state.composer!), "a.ts:2–4");
  assert.deepEqual(run({ type: "tap", file, side: "LEFT", line: 2, shift: false }, { type: "tap", file, side: "LEFT", line: 2, shift: false }).composer, null);
  assert.deepEqual(reviewReducer(state, { type: "cancel" }), { ...INITIAL_REVIEW });
});

test("review session: write, insert a suggestion, queue it, see it saving, then gone once GitHub has it", () => {
  let state = run({ type: "tap", file, side: "RIGHT", line: 2, shift: false }, { type: "edit", body: "Rename" }, { type: "suggest", lines: ["TWO_RENAMED"] });
  assert.equal(state.body, "Rename\n\n```suggestion\nTWO_RENAMED\n```");
  state = reviewReducer(state, { type: "send", pending: true });
  assert.equal(state.composer, null);
  assert.equal(state.drafts.length, 1);
  assert.equal(pendingCount(2, state.drafts), 3);
  state = reviewReducer(state, { type: "sent", id: 1 });
  assert.deepEqual(state.drafts, []);
  // An empty body sends nothing.
  assert.deepEqual(reviewReducer(run({ type: "tap", file, side: "RIGHT", line: 2, shift: false }), { type: "send", pending: false }).drafts, []);
});

test("review session: a failed send goes back into the composer; replies aim at a thread", () => {
  let state = run({ type: "reply", threadId: "T1", label: "riley-qa" }, { type: "edit", body: "Agreed" }, { type: "send", pending: true });
  assert.equal(state.drafts[0].pending, false, "a reply is never queued");
  state = reviewReducer(state, { type: "failed", id: 1, error: "boom" });
  assert.deepEqual(state.composer, { kind: "reply", threadId: "T1", label: "riley-qa" });
  assert.equal(state.body, "Agreed");
  assert.equal(composerLabel(state.composer!), "Reply to riley-qa");
  // While something else is being written, the failure stays listed instead.
  let busy = run({ type: "tap", file, side: "RIGHT", line: 2, shift: false }, { type: "edit", body: "x" }, { type: "send", pending: false }, { type: "tap", file, side: "RIGHT", line: 3, shift: false }, { type: "edit", body: "y" });
  busy = reviewReducer(busy, { type: "failed", id: 1, error: "boom" });
  assert.equal(busy.drafts[0].status, "failed");
  assert.equal(busy.body, "y");
  busy = reviewReducer(busy, { type: "dismissDraft", id: 1 });
  assert.deepEqual(busy.drafts, []);
});

test("review session: while a queued comment saves, Finish and a second Start wait for it", () => {
  let state = run({ type: "tap", file, side: "RIGHT", line: 2, shift: false }, { type: "edit", body: "First" }, { type: "send", pending: true });
  assert.equal(savingReview(state.drafts), true, "Finish is disabled");
  state = run(...[{ type: "tap", file, side: "RIGHT", line: 2, shift: false }, { type: "edit", body: "First" }, { type: "send", pending: true }, { type: "tap", file, side: "RIGHT", line: 3, shift: false }, { type: "edit", body: "Second" }] as Parameters<typeof reviewReducer>[1][]);
  const refused = reviewReducer(state, { type: "send", pending: true });
  assert.equal(refused, state, "a second queued comment waits for the first");
  assert.equal(reviewReducer(state, { type: "send", pending: false }).drafts.length, 2, "posting at once doesn't wait");
  state = reviewReducer(state, { type: "sent", id: 1 });
  assert.equal(savingReview(state.drafts), false);
  assert.equal(reviewReducer(state, { type: "send", pending: true }).drafts.length, 1);
});

test("the row at a diff's top is found again in the other layout's rows (issue #187)", () => {
  const options = { collapsed: new Set<string>(), viewed: new Set<string>() };
  const unified = buildRows([file, other], [], { ...options, split: false });
  const split = buildRows([file, other], [], { ...options, split: true });
  // "+2.5", new line 3: the same line in both.
  const added = unified.findIndex((row) => row.type === "line" && row.line.new === 3);
  const anchor = anchorOf(unified[added]!);
  assert.deepEqual(anchor, { path: "src/a.ts", at: "line", side: "RIGHT", line: 3 });
  const there = split[anchorIndex(split, anchor)]!;
  assert.equal(there.type === "split" && there.right?.new, 3);
  assert.equal(anchorIndex(unified, anchor), added);
  // A header names the file; a file that is gone is -1.
  assert.equal(anchorIndex(split, { path: "b.md", at: "file" }), split.findIndex((row) => row.type === "file" && row.path === "b.md"));
  assert.equal(anchorIndex(split, { path: "gone.ts", at: "line", side: "RIGHT", line: 4 }), -1);
});

test("a replacement's added and removed lines of the same number stay apart, and hunks and threads keep their place (issue #187)", () => {
  // 400 old lines replaced by 400 new ones, then a second hunk far down the file.
  const removed = Array.from({ length: 400 }, (_, i) => `-old${i + 1}`);
  const addedLines = Array.from({ length: 400 }, (_, i) => `+new${i + 1}`);
  const [replaced] = parsePatch(
    ["diff --git a/cards.ts b/cards.ts", "--- a/cards.ts", "+++ b/cards.ts", "@@ -1,400 +1,400 @@", ...removed, ...addedLines, "@@ -900,2 +900,2 @@", " keep", "-was", "+now", ""].join("\n"),
  );
  const onLine = thread("t", { path: "cards.ts", side: "RIGHT", line: 221 });
  const options = { collapsed: new Set<string>(), viewed: new Set<string>() };
  const unified = buildRows([replaced!], [onLine], { ...options, split: false });
  const split = buildRows([replaced!], [onLine], { ...options, split: true });
  // Added line 221 sits after all 400 removed lines in the unified diff, not on removed line 221.
  const added221 = unified.findIndex((row) => row.type === "line" && row.line.kind === "add" && row.line.new === 221);
  const removed221 = unified.findIndex((row) => row.type === "line" && row.line.kind === "del" && row.line.old === 221);
  assert.ok(added221 > 400);
  assert.equal(anchorIndex(unified, anchorOf(unified[added221]!)), added221);
  assert.equal(anchorIndex(unified, anchorOf(unified[removed221]!)), removed221);
  // Across layouts: unified added 221 is the split row whose right side is 221, and back.
  const splitAt = anchorIndex(split, anchorOf(unified[added221]!));
  const splitRow = split[splitAt]!;
  assert.equal(splitRow.type === "split" && splitRow.right?.new, 221);
  assert.equal(anchorIndex(unified, anchorOf(splitRow)), added221);
  // Round trips through the split diff keep the side the place came with: the split row of a
  // replacement holds removed 221 and added 221, and names the half it is asked for.
  const viaSplit = (from: number, side: "LEFT" | "RIGHT") => {
    const row = split[anchorIndex(split, anchorOf(unified[from]!))]!;
    return anchorIndex(unified, anchorOf(row, side));
  };
  assert.equal(viaSplit(removed221, "LEFT"), removed221);
  assert.equal(viaSplit(added221, "RIGHT"), added221);
  // Without the side, the split row names its added half (the old behaviour this guards against).
  assert.equal(viaSplit(removed221, "RIGHT"), added221);
  // And split → unified → split lands on the same split row from either side.
  const pair = split.findIndex((row) => row.type === "split" && row.left?.old === 221 && row.right?.new === 221);
  assert.ok(pair >= 0);
  for (const side of ["LEFT", "RIGHT"] as const) {
    const there = anchorIndex(unified, anchorOf(split[pair]!, side));
    assert.equal(anchorIndex(split, anchorOf(unified[there]!)), pair);
  }
  // A split row with only an old side names it, and finds the removed line.
  assert.equal(anchorIndex(unified, { path: "cards.ts", at: "line", side: "LEFT", line: 221 }), removed221);
  // The second hunk's header, not the file's.
  const hunk = unified.findIndex((row) => row.type === "hunk" && row.hunkIndex === 1);
  assert.deepEqual(anchorOf(unified[hunk]!), { path: "cards.ts", at: "hunk", hunk: 1 });
  const splitHunk = anchorIndex(split, anchorOf(unified[hunk]!));
  assert.equal(split[splitHunk]!.type === "hunk" && (split[splitHunk] as { hunkIndex: number }).hunkIndex, 1);
  // A line in the second hunk.
  const now = unified.findIndex((row) => row.type === "line" && row.line.new === 901 && row.line.kind === "add");
  const splitNow = split[anchorIndex(split, anchorOf(unified[now]!))]!;
  assert.equal(splitNow.type === "split" && splitNow.right?.new, 901);
  // The thread under added line 221, in both layouts.
  const threads = unified.findIndex((row) => row.type === "threads");
  assert.equal(threads, added221 + 1);
  assert.equal(anchorIndex(unified, anchorOf(unified[threads]!)), threads);
  const splitThreads = anchorIndex(split, anchorOf(unified[threads]!));
  assert.equal(split[splitThreads]!.type, "threads");
  // A line no longer there: the next one after it on that side.
  const next = unified.findIndex((row) => row.type === "line" && row.line.kind !== "del" && (row.line.new ?? 0) > 450);
  assert.ok(next > 0);
  assert.equal(anchorIndex(unified, { path: "cards.ts", at: "line", side: "RIGHT", line: 450 }), next);
});
