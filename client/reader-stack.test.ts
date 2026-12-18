import assert from "node:assert/strict";
import { test } from "node:test";
import { readerAfterOpen, readerAfterShown, shownIssueId, type ReaderEntry } from "./reader-stack.ts";

const ticket = (issueId: string, identifier: string): ReaderEntry => ({ screenId: "issue", params: { issueId, identifier, host: "h1" } });
const pr = { screenId: "pr", params: { repo: "acme/web", number: "7", issueId: "b", host: "h1" } } as const;

test("an in-place advance names the shown ticket and keeps the screen's params", () => {
  const stack = [ticket("a", "ABC-1")];
  const next = readerAfterShown(stack, 0, { issueId: "b", identifier: "ABC-2", title: "Second" });
  assert.equal(next[0].params.issueId, "a");
  assert.equal(shownIssueId(next[0]), "b");
  assert.equal(next[0].shown?.identifier, "ABC-2");
  assert.equal(readerAfterShown(next, 0, { issueId: "b", identifier: "ABC-2", title: "Second" }), next);
});

test("a pull request's Back to ticket returns to the shown ticket without a second copy", () => {
  const shown = readerAfterShown([ticket("a", "ABC-1")], 0, { issueId: "b", identifier: "ABC-2", title: "Second" });
  const withPr = readerAfterOpen(shown, "h1", { screenId: "pr", params: pr.params }, false)!;
  assert.equal(withPr.length, 2);
  const back = readerAfterOpen(withPr, "h1", { screenId: "issue", params: { issueId: "b" } }, false);
  assert.deepEqual(back, shown);
});

test("a followed ticket goes on top, and Back to the first ticket takes it off", () => {
  const stack = [ticket("a", "ABC-1")];
  const child = readerAfterOpen(stack, "h1", { screenId: "issue", params: { issueId: "c", identifier: "ABC-3" } }, false)!;
  assert.equal(child.length, 2);
  assert.deepEqual(readerAfterOpen(child, "h1", { screenId: "issue", params: { issueId: "a" } }, false), stack);
  const swapped = readerAfterOpen(child, "h2", { screenId: "issue", params: { issueId: "d" } }, true)!;
  assert.equal(swapped.length, 2);
  assert.equal(swapped[1].params.host, "h2");
  assert.equal(readerAfterOpen(child, "h1", { screenId: "board" }, false), null);
});
