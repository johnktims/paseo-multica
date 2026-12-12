import assert from "node:assert/strict";
import { test } from "node:test";
import { findReferences, maskCode, parseChatUrl, parsePrUrl, parseTicketUrl, referenceId, referenceLabel, trimUrl, type LinkScope } from "./links.ts";

const SCOPE: LinkScope = { appUrl: "https://multica.lumen.test", workspaceSlug: "lumen", prefixes: ["LUM"] };
const ID = "e1000000-0000-4000-8000-000000000002";

const labels = (text: string, scope: LinkScope = SCOPE) => findReferences(text, scope).map(referenceLabel);

test("a GitHub pull request URL, with its tab and anchor", () => {
  assert.deepEqual(parsePrUrl("https://github.com/lumen-demo/checkout-web/pull/101"), { kind: "pr", owner: "lumen-demo", repo: "checkout-web", number: 101, url: "https://github.com/lumen-demo/checkout-web/pull/101", tab: null, anchor: null });
  assert.equal(parsePrUrl("https://github.com/lumen-demo/checkout-web/pull/101/files")?.tab, "files");
  assert.equal(parsePrUrl("https://github.com/lumen-demo/checkout-web/pull/101/commits/abc123")?.tab, "files");
  assert.equal(parsePrUrl("https://github.com/lumen-demo/checkout-web/pull/101/checks")?.tab, "checks");
  const thread = parsePrUrl("https://github.com/lumen-demo/checkout-web/pull/101#discussion_r555");
  assert.equal(thread?.tab, "files");
  assert.equal(thread?.anchor, "discussion_r555");
  assert.equal(parsePrUrl("https://github.com/lumen-demo/checkout-web/pull/101#issuecomment-77")?.tab, "conversation");
  assert.equal(parsePrUrl("https://github.com/lumen-demo/checkout-web/pull/101#pullrequestreview-9")?.tab, "conversation");
  assert.equal(parsePrUrl("https://github.com/lumen-demo/checkout-web/pull/101/files#diff-0a1b")?.anchor, "diff-0a1b");
});

test("GitHub issues, other hosts and broken URLs are not pull requests", () => {
  assert.equal(parsePrUrl("https://github.com/lumen-demo/checkout-web/issues/101"), null);
  assert.equal(parsePrUrl("https://gitlab.com/lumen-demo/checkout-web/pull/101"), null);
  assert.equal(parsePrUrl("https://github.com/lumen-demo/checkout-web/pull/abc"), null);
  assert.equal(parsePrUrl("https://github.com/lumen-demo/checkout-web/pulls"), null);
  assert.equal(parsePrUrl("not a url"), null);
});

test("Multica ticket URLs of the connection's app, by key or id; mentions", () => {
  assert.deepEqual(parseTicketUrl("https://multica.lumen.test/lumen/issues/LUM-12", SCOPE), { kind: "ticket", key: "LUM-12", issueId: null, url: "https://multica.lumen.test/lumen/issues/LUM-12" });
  assert.equal(parseTicketUrl(`https://multica.lumen.test/lumen/issues/${ID}`, SCOPE)?.issueId, ID);
  assert.equal(parseTicketUrl(`https://multica.lumen.test/lumen/issues/${ID}/deliverables/x`, SCOPE)?.issueId, ID);
  assert.equal(parseTicketUrl("https://multica.lumen.test/ops/issues/OPS-1", SCOPE), null, "another workspace");
  assert.equal(parseTicketUrl("https://other.test/lumen/issues/LUM-12", SCOPE), null, "another app");
  assert.equal(parseTicketUrl("https://multica.lumen.test/lumen/projects/p1", SCOPE), null);
  assert.equal(parseTicketUrl("https://multica.lumen.test/lumen/issues/LUM-12", { ...SCOPE, appUrl: null }), null);
  assert.equal(parseTicketUrl("https://multica.lumen.test/ops/issues/OPS-1", { ...SCOPE, workspaceSlug: null })?.key, "OPS-1");
  assert.equal(parseTicketUrl("https://apps.test/multica/lumen/issues/LUM-3", { ...SCOPE, appUrl: "https://apps.test/multica" })?.key, "LUM-3");
  assert.equal(parseTicketUrl(`mention://issue/${ID}`, { ...SCOPE, appUrl: null })?.issueId, ID);
  assert.equal(parseTicketUrl("mention://agent/a1", SCOPE), null);
});

test("trailing punctuation is not part of a bare URL", () => {
  assert.equal(trimUrl("https://github.com/o/r/pull/1."), "https://github.com/o/r/pull/1");
  assert.equal(trimUrl("https://github.com/o/r/pull/1),"), "https://github.com/o/r/pull/1");
  assert.equal(trimUrl("https://en.test/wiki/A_(b)"), "https://en.test/wiki/A_(b)");
  assert.deepEqual(labels("See https://github.com/lumen-demo/checkout-web/pull/101. Then (https://github.com/lumen-demo/status-page/pull/7)!"), ["lumen-demo/checkout-web#101", "lumen-demo/status-page#7"]);
});

test("bare keys only with a known prefix, on word boundaries", () => {
  assert.deepEqual(labels("LUM-12 blocks LUM-3, see (LUM-4)."), ["LUM-12", "LUM-3", "LUM-4"]);
  assert.deepEqual(labels("UTF-8 and HTTP-2 and ISO-8601 are not tickets"), []);
  assert.deepEqual(labels("XLUM-12, LUM-12a, LUM-12-b, v1.LUM-2, path/LUM-5, #LUM-6, LUM-1.5"), []);
  assert.deepEqual(labels("lum-12 is lower case"), []);
  assert.deepEqual(labels("LUM-12", { ...SCOPE, prefixes: [] }), []);
  assert.deepEqual(labels("OPS-1 and LUM-1", { ...SCOPE, prefixes: ["OPS", "LUM"] }), ["OPS-1", "LUM-1"]);
});

test("nothing inside code spans, fenced or indented code", () => {
  const text = [
    "Inline `LUM-1 https://github.com/o/r/pull/1` and ``LUM-2 ` LUM-3``.",
    "```",
    "LUM-4 https://github.com/o/r/pull/4",
    "```",
    "~~~~ts",
    "LUM-5",
    "~~~~",
    "",
    "    LUM-6 indented",
    "",
    "LUM-7 after",
  ].join("\n");
  assert.deepEqual(labels(text), ["LUM-7"]);
  assert.equal(maskCode("a `b` c").length, 7);
  assert.deepEqual(labels("An unclosed ` backtick LUM-8"), ["LUM-8"]);
});

test("existing links: the link's target decides, not the keys in its text", () => {
  assert.deepEqual(labels("[LUM-1](https://github.com/lumen-demo/checkout-web/pull/101)"), ["lumen-demo/checkout-web#101"]);
  assert.deepEqual(labels("[LUM-1 notes](https://docs.example.com/LUM-1)"), []);
  assert.deepEqual(labels("<https://github.com/lumen-demo/checkout-web/pull/102>"), ["lumen-demo/checkout-web#102"]);
  assert.deepEqual(labels("[the ticket](https://multica.lumen.test/lumen/issues/LUM-9 \"title\")"), ["LUM-9"]);
  assert.deepEqual(labels("[ref]\n\n[ref]: https://github.com/lumen-demo/mobile-app/pull/31"), ["lumen-demo/mobile-app#31"]);
  assert.deepEqual(labels("![LUM-1](https://github.com/lumen-demo/checkout-web/pull/101)"), [], "an image is not a reference");
  assert.deepEqual(labels(`[@Builder](mention://agent/a1) and [LUM-2](mention://issue/${ID})`), ["Ticket"]);
  assert.deepEqual(labels("https://docs.example.com/LUM-1/guide and https://github.com/lumen-demo/checkout-web/issues/4"), []);
});

test("in order of appearance, once each", () => {
  const text = "LUM-2, https://github.com/lumen-demo/checkout-web/pull/101/files, LUM-2 again, https://github.com/lumen-demo/checkout-web/pull/101#issuecomment-1, https://multica.lumen.test/lumen/issues/LUM-3";
  const refs = findReferences(text, SCOPE);
  assert.deepEqual(refs.map(referenceId), ["ticket:LUM-2", "pr:lumen-demo/checkout-web#101", "ticket:LUM-3"]);
  assert.equal(refs[1].kind === "pr" && refs[1].tab, "files", "the first mention's tab");
  assert.deepEqual(findReferences("", SCOPE), []);
});

test("chat URLs of the connection's app (issue #127), and what the copy helpers make round-trips", async () => {
  const CHAT = "c2000000-0000-4000-8000-000000000001";
  assert.deepEqual(parseChatUrl(`https://multica.lumen.test/lumen/chat?session=${CHAT}`, SCOPE), { kind: "chat", chatId: CHAT, url: `https://multica.lumen.test/lumen/chat?session=${CHAT}` });
  assert.equal(parseChatUrl("https://multica.lumen.test/lumen/chat", SCOPE), null);
  assert.equal(parseChatUrl(`https://multica.lumen.test/ops/chat?session=${CHAT}`, SCOPE), null);
  assert.equal(parseChatUrl(`https://elsewhere.test/lumen/chat?session=${CHAT}`, SCOPE), null);
  const { chatWebUrl, commentWebUrl, ticketMarkdown, ticketWebUrl } = await import("../shared/web-links.ts");
  assert.equal(ticketWebUrl(SCOPE, "LUM-12"), "https://multica.lumen.test/lumen/issues/LUM-12");
  assert.equal(ticketWebUrl({ appUrl: null, workspaceSlug: "lumen" }, "LUM-12"), null);
  assert.equal(commentWebUrl(SCOPE, "LUM-12", "c1"), "https://multica.lumen.test/lumen/issues/LUM-12#comment-c1");
  assert.equal(ticketMarkdown("LUM-12", "Fix [the] retry", "https://x.test/a"), "[LUM-12 Fix \\[the\\] retry](https://x.test/a)");
  const pasted = `Ticket ${commentWebUrl(SCOPE, "LUM-12", "c1")} and chat ${chatWebUrl(SCOPE, CHAT)}.`;
  assert.deepEqual(findReferences(pasted, SCOPE).map(referenceId), ["ticket:LUM-12", `chat:${CHAT}`]);
});

test("a ticket URL's #comment- anchor is kept, to scroll to that comment", () => {
  assert.equal(parseTicketUrl("https://multica.lumen.test/lumen/issues/LUM-12#comment-71000000-0000-4000-8000-000000000001", SCOPE)?.commentId, "71000000-0000-4000-8000-000000000001");
  assert.equal(parseTicketUrl("https://multica.lumen.test/lumen/issues/LUM-12#other", SCOPE)?.commentId, undefined);
});

// A text from outside can hold a fragment with a broken percent escape ("#50%", "#r%E0%A4%A"). Reading
// it threw "URI malformed" out of a render and took the pull request's Conversation tab down.
test("a link whose fragment has a broken percent escape is still a link, and never throws", () => {
  for (const hash of ["#50%", "#discussion_r%E0%A4%A", "#%zz", "#issuecomment-1%"]) {
    const url = `https://github.com/lumen-demo/status-page/pull/7${hash}`;
    const ref = parsePrUrl(url);
    assert.equal(ref?.number, 7, hash);
    assert.deepEqual(labels(`See ${url} and [it](${url}).`), ["lumen-demo/status-page#7"], hash);
  }
  assert.equal(parsePrUrl("https://github.com/lumen-demo/status-page/pull/7#discussion_r12%")?.tab, "files");
});

test("no mix of link-ish pieces throws", () => {
  const pieces = ["https://github.com/a/b/pull/", "https://multica.lumen.test/lumen/", "issues/", "chat?session=", "#", "%", "%E0", "1", "LUM-", "[", "](", ")", "<", ">", "!", "`", "mention://issue/", " ", "\n", "#discussion_r", ":99999999"];
  let seed = 7;
  const next = () => (seed = (seed * 1103515245 + 12345) % 2 ** 31) >>> 8;
  for (let i = 0; i < 20000; i++) {
    let text = "";
    for (let j = 0; j < 1 + (next() % 9); j++) text += pieces[next() % pieces.length];
    assert.doesNotThrow(() => findReferences(text, SCOPE), JSON.stringify(text));
  }
});
