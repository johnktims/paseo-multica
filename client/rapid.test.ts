import assert from "node:assert/strict";
import { test } from "node:test";
import { bannerText, nextTicket, previousTicket, rapidOrder, reviewTickets, visit } from "./rapid.ts";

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
