import assert from "node:assert/strict";
import { test } from "node:test";
import { paramsIdentity, readerAfterOpen, readerAfterShown, readerTicket, shownIssueId, ticketIdentity, type ReaderEntry } from "./reader-stack.ts";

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

test("the reader's ticket is its topmost ticket, as advanced in place", () => {
  const four: ReaderEntry = { screenId: "issue", params: { issueId: "i4", identifier: "LUM-4", title: "Four", host: "h", scope: "all" } };
  const link: ReaderEntry = { screenId: "pr", params: { repo: "lumen/web", number: "7", host: "h" } };
  assert.equal(readerTicket([]), null);
  assert.deepEqual(readerTicket([four, link]), four.params);
  // Next active ticket moved it to LUM-3: the swipe target follows, keeping host and scope.
  assert.deepEqual(readerTicket([{ ...four, shown: { issueId: "i3", identifier: "LUM-3", title: "Three" } }]), { issueId: "i3", identifier: "LUM-3", title: "Three", host: "h", scope: "all" });
  assert.deepEqual(readerTicket([{ ...four, shown: { issueId: "i4", identifier: "LUM-4", title: "Four, renamed" } }]), { ...four.params, title: "Four, renamed" });
});

test("a ticket's identity carries host, connection and issue", () => {
  const sameId = { issueId: "i12", identifier: "LUM-12" };
  // The same issue id on two connections of one host are two tickets.
  assert.notEqual(paramsIdentity({ ...sameId, host: "h", connection: "ops" }, "h"), paramsIdentity({ ...sameId, host: "h" }, "h"));
  assert.notEqual(paramsIdentity({ ...sameId, host: "h" }, "h"), paramsIdentity({ ...sameId, host: "other" }, "h"));
  // The default connection, named or not, and a missing host (the screen's) are the same ticket.
  assert.equal(paramsIdentity({ ...sameId, host: "h", connection: "default" }, "h"), paramsIdentity(sameId, "h"));
  // What the workspace registers matches what the sidebar looks up, titles aside.
  assert.equal(ticketIdentity({ hostId: "h", connection: "ops" }, "i12"), paramsIdentity({ ...sameId, title: "Renamed", host: "h", connection: "ops" }, "elsewhere"));
  assert.equal(paramsIdentity({ host: "h" }, "h"), null);
});
