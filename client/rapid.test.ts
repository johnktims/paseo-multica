import assert from "node:assert/strict";
import { test } from "node:test";
import { bannerText, nextTicket, previousTicket, rapidOrder, reviewTickets, stableOrder, visit, bannerReducer } from "./rapid.ts";

const item = (issueId: string, running = false) => ({ issueId, identifier: issueId.toUpperCase(), running });

test("rapid order: unread inbox newest first, then reviews, then the board; no repeats, running skipped", () => {
  const order = rapidOrder({
    inbox: [
      { ...item("a"), unread: true, at: "2026-01-01T10:00:00Z" },
      { ...item("b"), unread: false, at: "2026-01-01T12:00:00Z" },
      { ...item("c"), unread: true, at: "2026-01-01T11:00:00Z" },
      { ...item("d", true), unread: true, at: "2026-01-01T13:00:00Z" },
    ],
    reviews: [item("e"), item("a")],
    board: [item("b"), item("f", true), item("g"), item("e")],
  });
  assert.deepEqual(
    order.map((i) => i.issueId),
    ["c", "a", "e", "b", "g"],
  );
});

test("next skips the current ticket and the ones handled this session", () => {
  const order = rapidOrder({ inbox: [], reviews: [item("a"), item("b")], board: [item("c")] });
  assert.equal(nextTicket(order, "a", new Set())?.issueId, "b");
  assert.equal(nextTicket(order, "a", new Set(["b"]))?.issueId, "c");
  assert.equal(nextTicket(order, "c", new Set(["a", "b"])), null);
  assert.equal(nextTicket(order, null, new Set())?.issueId, "a");
});

test("next walks forward through three or more tickets and wraps, never bouncing", () => {
  const order = [item("b"), item("c"), item("d"), item("e")];
  const walk: string[] = [];
  let current: string | null = "b";
  for (let i = 0; i < 5; i++) {
    current = nextTicket(order, current, new Set())!.issueId;
    walk.push(current);
  }
  assert.deepEqual(walk, ["c", "d", "e", "b", "c"]);
  // Handled ones are skipped, wrapping included; from a ticket outside the order, the first.
  assert.equal(nextTicket(order, "e", new Set(["b"]))?.issueId, "c");
  assert.equal(nextTicket(order, "zzz", new Set())?.issueId, "b");
});

test("the order stays put when reading an item reshuffles the sources", () => {
  // B, C, D are unread; arriving at B marks it read, so the fresh order drops it (it isn't on the board).
  let order = stableOrder([], [item("b"), item("c"), item("d")], null);
  order = stableOrder(order, [item("c"), item("d")], "b");
  assert.equal(nextTicket(order, "b", new Set())?.issueId, "c");
  // At C, C was read too and the board now lists B again at the end: still C → D, then wrap to B.
  order = stableOrder(order, [item("d"), item("b")], "c");
  assert.equal(nextTicket(order, "c", new Set())?.issueId, "d");
  assert.equal(nextTicket(order, "d", new Set())?.issueId, "b");
  // A new unread item comes right after the current ticket.
  order = stableOrder(order, [item("n"), item("d"), item("b")], "d");
  assert.equal(nextTicket(order, "d", new Set())?.issueId, "n");
  // Gone tickets drop out, the current one stays as the anchor.
  order = stableOrder(order, [item("b")], "d");
  assert.deepEqual(order.map((i) => i.issueId), ["b", "d"]);
});

test("review tickets: In Review with a PR in Needs my review; running agents marked", () => {
  const rows = [
    { issueId: "1", identifier: "T-1", group: "review" },
    { issueId: "2", identifier: "T-2", group: "review" },
    { issueId: "3", identifier: "T-3", group: "approved" },
    { issueId: "4", identifier: "T-4", group: "review" },
  ];
  const issues = [
    { id: "1", statusCategory: "in_review" },
    { id: "2", statusCategory: "in_progress" },
    { id: "3", statusCategory: "in_review" },
    { id: "4", statusCategory: "in_review", activity: { state: "running" } },
  ];
  assert.deepEqual(reviewTickets(rows, issues), [
    { issueId: "1", identifier: "T-1", running: false },
    { issueId: "4", identifier: "T-4", running: true },
  ]);
});

test("history: previous is the last other visit; revisits move to the end", () => {
  let history: string[] = [];
  for (const id of ["a", "b", "c", "b"]) history = visit(history, id);
  assert.deepEqual(history, ["a", "c", "b"]);
  assert.equal(previousTicket(history, "b"), "c");
  assert.equal(previousTicket(["a"], "a"), null);
  assert.equal(visit(["x", "y"], "z", 2).length, 2);
});

test("banner text names what was done and where it goes", () => {
  assert.equal(bannerText("Review submitted.", { identifier: "LUM-6" }), "Review submitted. Next: LUM-6");
  assert.equal(bannerText("Merged.", null), "Merged. You're all caught up.");
});

test("the jump banner is dropped when the user moves on, and never starts from a ticket they left", () => {
  const handed = { type: "handed" as const, actedOn: "a", shown: "a", done: "Sent.", target: "c" };
  const banner = bannerReducer<string>(null, handed);
  assert.deepEqual(banner, { for: "a", done: "Sent.", target: "c" });
  // Re-rendering on the same ticket keeps it; moving to B (Next, a sub-issue, previous) drops it.
  assert.equal(bannerReducer(banner, { type: "shown", issueId: "a" }), banner);
  assert.equal(bannerReducer(banner, { type: "shown", issueId: "b" }), null);
  // The comment's success arrives after the user already went to B: no banner, no jump.
  assert.equal(bannerReducer<string>(null, { ...handed, shown: "b" }), null);
  assert.equal(bannerReducer(banner, { type: "clear" }), null);
});
