import assert from "node:assert/strict";
import { test } from "node:test";
import { bannerText, headerNavigation, handBackOutcome, nextTicket, pickNavigation, previousTicket, rapidKey, rapidOrder, reviewTickets, splitRapidKey, stableOrder, visit, bannerReducer } from "./rapid.ts";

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

test("several hosts: unread inbox merged newest first across hosts, then this host's reviews and board", () => {
  const on = (source: string, issueId: string) => ({ ...item(issueId), source });
  const order = rapidOrder({
    inbox: [
      { ...on("laptop", "a"), unread: true, at: "2026-01-01T10:00:00Z" },
      { ...on("build", "a"), unread: true, at: "2026-01-01T12:00:00Z" },
      { ...on("build/ops", "x"), unread: true, at: "2026-01-01T11:00:00Z" },
      { ...on("build", "y"), unread: false, at: "2026-01-01T13:00:00Z" },
    ],
    reviews: [on("laptop", "r")],
    board: [on("laptop", "a"), on("laptop", "b")],
  });
  // The same issue id on two hosts is two tickets; the laptop's "a" isn't repeated from the board.
  assert.deepEqual(order.map(rapidKey), ["build:a", "build/ops:x", "laptop:a", "laptop:r", "laptop:b"]);
});

test("several hosts: next walks every host's ticket in order and routes each by its own source", () => {
  const on = (source: string, issueId: string) => ({ ...item(issueId), source });
  const order = [on("laptop", "a"), on("build", "a"), on("build/ops", "x"), on("laptop", "b")];
  const walk: string[] = [];
  let current: string | null = "laptop:a";
  const handled = new Set<string>();
  for (let i = 0; i < 3; i++) {
    handled.add(current!);
    const next = nextTicket(order, current, handled)!;
    walk.push(rapidKey(next));
    current = rapidKey(next);
  }
  assert.deepEqual(walk, ["build:a", "build/ops:x", "laptop:b"]);
  handled.add(current!);
  assert.equal(nextTicket(order, current, handled), null);
  assert.deepEqual(splitRapidKey("build/ops:x"), { source: "build/ops", issueId: "x" });
  assert.deepEqual(splitRapidKey("x"), { source: null, issueId: "x" });
});

test("several hosts: a stable order tells two hosts' tickets with the same id apart", () => {
  const on = (source: string, issueId: string) => ({ ...item(issueId), source });
  const first = stableOrder([], [on("laptop", "a"), on("build", "a")], "laptop:a");
  const again = stableOrder(first, [on("build", "a"), on("build", "c"), on("laptop", "a")], "laptop:a");
  assert.deepEqual(again.map(rapidKey), ["laptop:a", "build:c", "build:a"]);
});

test("several hosts: after Next moves to another host, that host's board queues behind the unread inbox", () => {
  const on = (source: string, issueId: string) => ({ ...item(issueId), source });
  // Walking from the laptop: two unread inbox items on each host, then the laptop's board.
  const walked = [on("laptop", "a"), on("build", "b"), on("laptop", "c"), on("build", "d"), on("laptop", "board1")];
  // Now on build:b (read, so out of the inbox part): the laptop board is gone, build's board appears.
  const fresh = [on("laptop", "c"), on("build", "d"), on("build", "board2")];
  const order = stableOrder(walked, fresh, "build:b", (i) => i.issueId.startsWith("board"));
  assert.deepEqual(order.map(rapidKey), ["build:b", "laptop:c", "build:d", "build:board2"]);
  assert.equal(rapidKey(nextTicket(order, "build:b", new Set(["laptop:a", "build:b"]))!), "laptop:c");
});

test("one previous / next pair: Jump to next walks the tickets needing you, off the list it came from", () => {
  const calls: string[] = [];
  const jump = (on: boolean, next: { identifier: string } | null) => ({ on, next, goNext: () => calls.push("rapid-next"), hasPrevious: true, goPrevious: () => calls.push("rapid-prev") });
  const list = { previous: () => calls.push("list-prev"), next: () => calls.push("list-next") };
  const on = pickNavigation(jump(true, { identifier: "LUM-3" }), list);
  assert.equal(on.next?.label, "Next: LUM-3");
  assert.equal(on.next?.accent, true);
  on.next?.go();
  on.previous?.go();
  const off = pickNavigation(jump(false, { identifier: "LUM-3" }), list);
  assert.equal(off.next?.label, "Next ticket");
  assert.equal(off.next?.accent, false);
  off.next?.go();
  off.previous?.go();
  assert.deepEqual(calls, ["rapid-next", "rapid-prev", "list-next", "list-prev"]);
  const caughtUp = pickNavigation(jump(true, null), list);
  assert.equal(caughtUp.next, null);
  assert.equal(caughtUp.caughtUp, true);
  const fromSearch = pickNavigation(jump(false, null), null);
  assert.equal(fromSearch.next, null);
  assert.equal(fromSearch.previous, null);
});

test("a phone's header keeps the Jump to next pair over its Active tickets pair (SWE-1667)", () => {
  const go = () => {};
  const active = { caughtUp: false, previous: null, next: { label: "Next active ticket", go, accent: false } };
  const jump = (on: boolean, next: { identifier: string } | null) => ({ on, next, goNext: go, hasPrevious: true, goPrevious: go });
  const on = pickNavigation(jump(true, { identifier: "LUM-3" }), null);
  assert.equal(on.jump, true);
  assert.equal(headerNavigation(on, active), on);
  const caughtUp = pickNavigation(jump(true, null), null);
  assert.equal(headerNavigation(caughtUp, active), caughtUp);
  const off = pickNavigation(jump(false, null), { previous: go, next: go });
  assert.equal(off.jump, undefined);
  assert.equal(headerNavigation(off, active), active);
  assert.equal(headerNavigation(undefined, active), active);
  assert.equal(headerNavigation(off, null), off);
});

test("handing back: banner only with Jump to next on and a next ticket; a sent comment is quiet otherwise", () => {
  assert.equal(handBackOutcome(true, true, true), "banner");
  assert.equal(handBackOutcome(true, true, false), "banner");
  // Jump to next on, nowhere to go: the in-place "Sent" is the confirmation.
  assert.equal(handBackOutcome(true, false, true), "none");
  assert.equal(handBackOutcome(true, false, false), "toast");
  // Jump to next off: still marked handled, no toast for a comment.
  assert.equal(handBackOutcome(false, true, true), "none");
  assert.equal(handBackOutcome(false, false, false), "toast");
});
