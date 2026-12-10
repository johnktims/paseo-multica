import assert from "node:assert/strict";
import { test } from "node:test";
import { FULL_MS, IssueStore, PAGE_SIZE, SYNC_MS } from "./issue-store.ts";
import type { RawIssue } from "./issues.ts";

function issue(n: number, extra: Partial<RawIssue> & { position?: number } = {}): RawIssue {
  return {
    id: `id-${n}`, identifier: `LUM-${n}`, title: `Ticket ${n}`, description: "", status_category: "todo", status_name: "Todo", status: "todo", priority: "none",
    assignee_id: null, assignee_type: null, creator_id: null, blocked_count: 0, project_id: null, last_activity_at: null, updated_at: `2026-01-01T00:00:${String(n % 60).padStart(2, "0")}Z`,
    position: n, ...extra,
  } as RawIssue;
}

// A fake Multica: GET /api/issues over `rows`, counting requests; `windowRows` answers the update window.
function setup(count: number) {
  let rows = Array.from({ length: count }, (_, i) => issue(i + 1));
  let windowRows: RawIssue[] = [];
  let routeWorks = true;
  let clock = 1_000_000;
  const calls: string[] = [];
  const announced: string[] = [];
  const store = new IssueStore({
    get: async (path) => {
      calls.push(path);
      if (!routeWorks) throw new Error("GET /api/issues: HTTP 404");
      const params = new URL(path, "http://x").searchParams;
      if (params.get("date_field") === "updated_at") return { issues: windowRows, total: windowRows.length };
      const offset = Number(params.get("offset"));
      return { issues: rows.slice(offset, offset + Number(params.get("limit"))), total: rows.length };
    },
    cli: async (args) => {
      calls.push(`cli ${args.join(" ")}`);
      const offset = Number(args[args.indexOf("--offset") + 1] ?? 0);
      return { issues: rows.slice(offset, offset + PAGE_SIZE), has_more: offset + PAGE_SIZE < rows.length };
    },
    now: () => clock,
    changed: (key) => announced.push(key),
  });
  return {
    store,
    calls,
    announced,
    tick: (ms: number) => (clock += ms),
    now: () => clock,
    setRows: (next: RawIssue[]) => (rows = next),
    setWindow: (next: RawIssue[]) => (windowRows = next),
    breakRoute: () => (routeWorks = false),
  };
}

test("the first read lists every page once; reads after it answer from memory", async () => {
  const t = setup(250);
  const [a, b] = await Promise.all([t.store.rows("k"), t.store.rows("k")]);
  assert.equal(a.length, 250);
  assert.deepEqual(a.map((row) => row.id), b.map((row) => row.id));
  assert.equal(t.calls.length, 3, "three pages, shared by the two reads");
  t.tick(SYNC_MS - 1);
  await t.store.rows("k");
  assert.equal(t.calls.length, 3);
});

test("a poll's updated rows are patched in, in board position, and count as a sync", async () => {
  const t = setup(5);
  await t.store.rows("k");
  t.tick(SYNC_MS * 2);
  assert.equal(t.store.patch("k", [issue(3, { title: "Renamed", updated_at: "2026-02-01T00:00:00Z" }), issue(9, { position: 2.5 })], t.now()), true);
  const rows = await t.store.rows("k");
  assert.equal(t.calls.length, 1, "no request: the poll just synced it");
  assert.deepEqual(rows.map((row) => row.id), ["id-1", "id-2", "id-9", "id-3", "id-4", "id-5"]);
  assert.equal(rows[3]!.title, "Renamed");
  assert.equal(t.store.patch("k", [issue(3, { title: "Renamed", updated_at: "2026-02-01T00:00:00Z" })], t.now()), false, "the same row again changes nothing");
});

test("a store nobody patched for a while, or one written to, asks for the update window first", async () => {
  const t = setup(3);
  await t.store.rows("k");
  t.setWindow([issue(2, { title: "Changed elsewhere", updated_at: "2026-03-01T00:00:00Z" })]);
  t.tick(SYNC_MS + 1);
  const rows = await t.store.rows("k");
  assert.equal(rows[1]!.title, "Changed elsewhere");
  assert.match(t.calls.at(-1)!, /date_field=updated_at/);
  const before = t.calls.length;
  await t.store.rows("k");
  assert.equal(t.calls.length, before, "synced again");
  t.store.touch("k");
  t.setWindow([issue(1, { status: "done", status_category: "done", updated_at: "2026-03-02T00:00:00Z" })]);
  assert.equal((await t.store.rows("k"))[0]!.status, "done");
  assert.equal(t.calls.length, before + 1);
});

test("a window cut off at a page lists everything again", async () => {
  const t = setup(3);
  await t.store.rows("k");
  t.store.patch("k", [issue(1)], t.now(), false);
  t.setRows([issue(1), issue(2)]);
  const rows = await t.store.rows("k");
  assert.deepEqual(rows.map((row) => row.id), ["id-1", "id-2"], "the full list drops the deleted ticket");
});

test("a full list again after FULL_MS, in the background, announced only when it changed", async () => {
  const t = setup(3);
  const first = await t.store.rows("k");
  t.tick(FULL_MS + 1);
  t.store.patch("k", [], t.now());
  const stale = await t.store.rows("k");
  assert.equal(stale.length, 3, "served at once");
  await t.store.reload("k", true);
  assert.deepEqual(t.announced, [], "nothing changed");
  assert.equal((await t.store.rows("k"))[0], first[0], "unchanged rows keep their object");
  t.setRows([issue(1), issue(3)]);
  t.tick(FULL_MS + 1);
  t.store.patch("k", [], t.now());
  await t.store.rows("k");
  await t.store.reload("k", true);
  assert.deepEqual(t.announced, ["k"]);
  assert.deepEqual((await t.store.rows("k")).map((row) => row.id), ["id-1", "id-3"]);
});

test("without the route, the CLI lists the pages", async () => {
  const t = setup(150);
  t.breakRoute();
  const rows = await t.store.rows("k");
  assert.equal(rows.length, 150);
  assert.equal(t.calls.filter((call) => call.startsWith("cli issue list")).length, 2);
});

test("connections keep their own lists, and patches wait for the first load", async () => {
  const t = setup(2);
  assert.equal(t.store.patch("other", [issue(7)], t.now()), false);
  await t.store.rows("k");
  assert.equal(t.store.loaded("other"), false);
  assert.equal(t.store.peek("k", "id-2")?.identifier, "LUM-2");
});

test("stream rows (issue #134): merged onto the store's row, newer revisions only, deletions", async () => {
  const { store, setRows } = setup(3);
  setRows(Array.from({ length: 3 }, (_, i) => ({ ...issue(i + 1), revision: 1, labels: [] }) as RawIssue));
  await store.rows("k");
  const before = store.version("k");
  const row = { ...issue(2), revision: 3, labels: [{ id: "l1", name: "ui", color: "#000" }] } as RawIssue;
  // Before the first load nothing is kept; after it a newer row is.
  assert.equal(store.upsert("other", row), false);
  assert.equal(store.upsert("k", { ...row, status: "in_review" } as RawIssue), true);
  assert.equal(store.peek("k", "id-2")?.status, "in_review");
  assert.equal(store.version("k"), before + 1);
  // The same revision again, or an older one: nothing changes.
  assert.equal(store.upsert("k", { ...row, status: "done" } as RawIssue), false);
  assert.equal(store.upsert("k", { ...row, revision: 2, status: "done" } as RawIssue), false);
  // A field the event leaves out keeps the store's value; a field the list doesn't have isn't added.
  const { labels: _labels, ...withoutLabels } = { ...row, revision: 4, title: "Renamed", description_revision: 7 } as RawIssue & { description_revision: number };
  assert.equal(store.upsert("k", withoutLabels as RawIssue), true);
  assert.deepEqual(store.peek("k", "id-2")?.labels, [{ id: "l1", name: "ui", color: "#000" }]);
  assert.equal("description_revision" in (store.peek("k", "id-2") as object), false);
  // A poll that started before the event can't put the older row back.
  store.patch("k", [{ ...issue(2), revision: 3 } as RawIssue], 2_000_000);
  assert.equal(store.peek("k", "id-2")?.title, "Renamed");
  // A new ticket goes in by position; labels at a new revision; a deletion takes it out.
  assert.equal(store.upsert("k", { ...issue(9), position: 0, revision: 1 } as RawIssue), true);
  assert.equal((await store.rows("k"))[0]?.id, "id-9");
  assert.equal(store.amend("k", "id-9", { labels: [{ id: "l2", name: "api", color: "#111" }], revision: 2 }), true);
  assert.equal(store.amend("k", "id-9", { labels: [], revision: 2 }), false, "same revision again");
  assert.equal(store.remove("k", "id-9"), true);
  assert.equal(store.remove("k", "id-9"), false);
  assert.ok(!(await store.rows("k")).some((row) => row.id === "id-9"));
});
