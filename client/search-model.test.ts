import assert from "node:assert/strict";
import { test } from "node:test";
import type { AgentSummary, PrListRow, SearchHit, Tree } from "../shared/contracts.ts";
import { addRecentQuery, addRecentTicket, clearRecents, isExactKey, isFresh, keyPattern, matchAgents, matchLabel, matchProjects, matchPrs, mergeHits, moveHighlight, narrowAnswer, searchTerm, splitHits, textScore } from "./search-model.ts";

const hit = (identifier: string, minutesAgo: number, extra: Partial<SearchHit> = {}): SearchHit => ({
  id: `id-${identifier}`,
  identifier,
  title: `Title of ${identifier}`,
  statusCategory: "todo",
  statusName: "Todo",
  matchSource: "title",
  number: Number(identifier.split("-")[1]),
  updatedAt: new Date(Date.parse("2026-12-01T12:00:00Z") - minutesAgo * 60_000).toISOString(),
  ...extra,
});

test("key pattern: a key with any prefix or a bare number", () => {
  assert.deepEqual(keyPattern("lum-12"), { prefix: "LUM", number: 12 });
  assert.deepEqual(keyPattern(" OPS-3 "), { prefix: "OPS", number: 3 });
  assert.deepEqual(keyPattern("#7"), { prefix: null, number: 7 });
  assert.deepEqual(keyPattern("42"), { prefix: null, number: 42 });
  assert.equal(keyPattern("LUM-"), null);
  assert.equal(keyPattern("retry 2"), null);
  assert.equal(keyPattern("-12"), null);
});

test("search term: two characters, or one for a key or number", () => {
  assert.equal(searchTerm(""), null);
  assert.equal(searchTerm("  "), null);
  assert.equal(searchTerm("r"), null);
  assert.equal(searchTerm("re"), "re");
  assert.equal(searchTerm("7"), "7");
  assert.equal(searchTerm("#7"), "7");
  assert.equal(searchTerm("lum-12"), "LUM-12");
  assert.equal(searchTerm("  card   payments "), "card payments");
  assert.equal(searchTerm("x".repeat(300))?.length, 200);
});

test("exact key: the key, or the number for a bare number", () => {
  assert.equal(isExactKey(hit("LUM-12", 0), "LUM-12"), true);
  assert.equal(isExactKey(hit("LUM-12", 0), "OPS-12"), false);
  assert.equal(isExactKey(hit("LUM-12", 0), "12"), true);
  assert.equal(isExactKey(hit("LUM-120", 0), "12"), false);
  assert.equal(isExactKey({ identifier: "OPS-12" }, "12"), true);
  assert.equal(isExactKey(hit("LUM-12", 0), "crash"), false);
});

test("stale answers: only the current query's", () => {
  assert.equal(isFresh({ term: "retry" }, "retry"), true);
  assert.equal(isFresh({ term: "retr" }, "retry"), false);
  assert.equal(isFresh(undefined, "retry"), false);
  assert.equal(isFresh({ term: "retry" }, null), false);
  // A late answer for an earlier query never mixes in.
  const merged = mergeHits(
    [
      { source: "laptop", term: "retry", hits: [hit("LUM-1", 5)] },
      { source: "box", term: "retr", hits: [hit("OPS-8", 1)] },
    ],
    "retry",
  );
  assert.deepEqual(merged.map((row) => row.hit.identifier), ["LUM-1"]);
  assert.deepEqual(mergeHits([{ source: "laptop", term: "retry", hits: [hit("LUM-1", 5)] }], null), []);
});

test("merge: exact key first, then each host's order, interleaved newest first", () => {
  const laptop = { source: "laptop", term: "12", hits: [hit("LUM-3", 50), hit("LUM-12", 400), hit("LUM-5", 10)] };
  const box = { source: "box", term: "12", hits: [hit("OPS-7", 20), hit("OPS-12", 100)] };
  const merged = mergeHits([laptop, box], "12");
  assert.deepEqual(merged.map((row) => `${row.source}:${row.hit.identifier}`), ["box:OPS-12", "laptop:LUM-12", "box:OPS-7", "laptop:LUM-3", "laptop:LUM-5"]);
  assert.deepEqual(merged.map((row) => row.exact), [true, true, false, false, false]);
  // A host keeps its own order even when its later hit is newer than its first.
  assert.deepEqual(
    mergeHits([{ source: "laptop", term: "card", hits: [hit("LUM-1", 500), hit("LUM-2", 1)] }], "card").map((row) => row.hit.identifier),
    ["LUM-1", "LUM-2"],
  );
  // The order doesn't depend on which host answered first.
  assert.deepEqual(mergeHits([box, laptop], "12").map((row) => row.hit.identifier), merged.map((row) => row.hit.identifier));
  // The same ticket twice from one source shows once; the same id on two sources shows twice.
  const twice = mergeHits([{ source: "laptop", term: "x1", hits: [hit("LUM-1", 1), hit("LUM-1", 1)] }, { source: "box", term: "x1", hits: [hit("LUM-1", 1)] }], "x1");
  assert.equal(twice.length, 2);
});

// Issue #154: a word only an old ticket has used to say "Nothing matches" unless "Include closed" was on.
// Closed tickets now always come, under "Closed" after the open ones; a key finds its ticket whatever
// its status.
test("closed tickets: after the open ones, the exact key first whatever its status", () => {
  const done = { statusCategory: "done", statusName: "Done" };
  const cancelled = { statusCategory: "cancelled", statusName: "Cancelled" };
  const laptop = { source: "laptop", term: "glossary", hits: [hit("LUM-18", 5, done), hit("LUM-4", 50), hit("LUM-30", 1, cancelled)] };
  const box = { source: "box", term: "glossary", hits: [hit("OPS-2", 20), hit("OPS-9", 3, done)] };
  const parts = splitHits(mergeHits([laptop, box], "glossary"));
  assert.deepEqual(parts.exact, []);
  assert.deepEqual(parts.open.map((row) => row.hit.identifier), ["OPS-2", "LUM-4"]);
  assert.deepEqual(parts.closed.map((row) => row.hit.identifier), ["LUM-18", "OPS-9", "LUM-30"]);
  // Only closed tickets match: they are the list, not "Nothing matches".
  const old = splitHits(mergeHits([{ source: "laptop", term: "glossary", hits: [hit("LUM-18", 5, done)] }], "glossary"));
  assert.deepEqual([old.open.length, old.closed.map((row) => row.hit.identifier)], [0, ["LUM-18"]]);
  // A closed ticket's key: that ticket, at the top.
  const key = splitHits(mergeHits([{ source: "laptop", term: "LUM-18", hits: [hit("LUM-18", 5, done)] }], "LUM-18"));
  assert.deepEqual(key.exact.map((row) => row.hit.identifier), ["LUM-18"]);
  assert.deepEqual([key.open.length, key.closed.length], [0, 0]);
});

test("match labels", () => {
  assert.equal(matchLabel("comment"), "in a comment");
  assert.equal(matchLabel("description"), "in the description");
  assert.equal(matchLabel("title"), null);
  assert.equal(matchLabel(null), null);
});

test("recents: newest first, no duplicates, at most eight, cleared together", () => {
  let queries: string[] = [];
  for (const query of ["a1", "b2", "c3", "d4", "e5", "f6", "g7", "h8", "i9"]) queries = addRecentQuery(queries, query);
  assert.equal(queries.length, 8);
  assert.equal(queries[0], "i9");
  assert.equal(queries.includes("a1"), false);
  queries = addRecentQuery(queries, " C3 ");
  assert.deepEqual(queries.slice(0, 2), ["C3", "i9"]);
  assert.equal(queries.filter((query) => query.toLowerCase() === "c3").length, 1);
  assert.deepEqual(addRecentQuery(["x"], "   "), ["x"]);

  const ticket = (source: string, issueId: string) => ({ source, issueId, identifier: issueId, title: issueId, at: "2026-12-01T12:00:00Z" });
  let tickets = [ticket("laptop", "1"), ticket("box", "1"), ticket("laptop", "2")];
  tickets = addRecentTicket(tickets, ticket("laptop", "2"));
  assert.deepEqual(tickets.map((item) => `${item.source}:${item.issueId}`), ["laptop:2", "laptop:1", "box:1"]);
  for (let i = 3; i < 12; i++) tickets = addRecentTicket(tickets, ticket("box", String(i)));
  assert.equal(tickets.length, 8);
  assert.deepEqual(clearRecents({ queries: ["a"], tickets, includeClosed: true }), { queries: [], tickets: [], includeClosed: true });
});

test("text score: whole, start, word start, anywhere", () => {
  assert.equal(textScore("status page", "Status page"), 4);
  assert.equal(textScore("stat", "Status page"), 3);
  assert.equal(textScore("page", "Status page"), 2);
  assert.equal(textScore("atus", "Status page"), 1);
  assert.equal(textScore("zzz", "Status page"), null);
  assert.equal(textScore("a", null), null);
});

test("client-side matches: projects, agents and open pull requests", () => {
  const tree: Tree = {
    folders: [{ id: "f1", name: "Platform", parentId: null, projects: [{ id: "p1", title: "Status page", issueCount: 3, lastActivityAt: null }] }],
    unfiled: [{ id: "p2", title: "Page speed", issueCount: 1, lastActivityAt: null }],
    foldersError: null,
  } as unknown as Tree;
  assert.deepEqual(matchProjects([{ source: "laptop", tree }, { source: "box", tree: undefined }], "page").map((project) => project.title), ["Page speed", "Status page"]);
  assert.deepEqual(matchProjects([{ source: "laptop", tree }], "platform"), []);

  const agent = (name: string) => ({ id: name, name, runtimeOnline: true, working: false, activeRuns: [], lastRun: null }) as AgentSummary;
  assert.deepEqual(matchAgents([{ source: "laptop", agents: [agent("Builder"), agent("Reviewer")] }, { source: "box", agents: [agent("Builder")] }], "build").map((match) => match.source), ["laptop", "box"]);

  const pr = (number: number, title: string, branch?: string) => ({ issueId: "i", identifier: "LUM-1", ticketTitle: "t", repo: "lumen-demo/checkout-web", number, title, url: "", author: "a", isDraft: false, additions: 0, deletions: 0, changedFiles: 0, checks: { passed: 0, skipped: 0, failed: 0, pending: 0 }, reviewDecision: null, viewerReview: null, viewerIsAuthor: false, reviewRequested: false, mergeStateStatus: null, updatedAt: "", ...(branch ? { branch } : {}) }) as PrListRow;
  const rows = [pr(101, "Retry card payments", "lum-1-retry-timeouts"), pr(102, "Checkout steps")];
  const lists = [{ source: "laptop", rows }];
  assert.deepEqual(matchPrs(lists, "retry").map((match) => match.row.number), [101]);
  assert.deepEqual(matchPrs(lists, "checkout-web#102").map((match) => match.row.number), [102]);
  assert.deepEqual(matchPrs(lists, "#102").map((match) => match.row.number), [102]);
  assert.deepEqual(matchPrs(lists, "timeouts").map((match) => match.row.number), [101]);
  // An older host sends no branch.
  assert.deepEqual(matchPrs(lists, "steps").map((match) => match.row.number), [102]);
});

test("highlight: first row, then clamped moves; a vanished row restarts at the top", () => {
  const keys = ["a", "b", "c"];
  assert.equal(moveHighlight(keys, null, 1), "a");
  assert.equal(moveHighlight(keys, "a", 1), "b");
  assert.equal(moveHighlight(keys, "c", 1), "c");
  assert.equal(moveHighlight(keys, "a", -1), "a");
  assert.equal(moveHighlight(keys, "gone", 1), "a");
  assert.equal(moveHighlight([], "a", 1), null);
});

test("narrowAnswer: the last answer, cut to what the longer text still matches, until the host answers it", () => {
  const answer = {
    source: "h",
    term: "retry",
    hits: [
      hit("LUM-1", 1, { title: "Retry cache misses" }),
      hit("LUM-2", 2, { title: "Retry timeouts" }),
      hit("LUM-3", 3, { title: "Other", matchSource: "comment", snippet: "the retry cache was cold" }),
      hit("LUM-4", 4, { title: "Other", matchSource: "description" }),
    ],
  };
  assert.deepEqual(narrowAnswer(answer, "retry cache")!.hits.map((one) => one.identifier), ["LUM-1", "LUM-3", "LUM-4"]);
  assert.equal(narrowAnswer(answer, "retry cache")!.term, "retry cache");
  assert.equal(narrowAnswer(answer, "retry"), answer);
  assert.equal(narrowAnswer(answer, "ret"), null, "a shorter text waits for its own answer");
  assert.equal(narrowAnswer(answer, "cache"), null);
  assert.equal(narrowAnswer({ ...answer, term: "LUM" }, "LUM-1"), null, "a key goes to the host");
  assert.equal(narrowAnswer(answer, null), null);
});
