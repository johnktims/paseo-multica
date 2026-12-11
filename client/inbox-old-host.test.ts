// Follow-up to #138: a host on the plugin from before inbox filters (#141), as a stub that answers the
// inbox list in its old shape (no actor id, project, labels, assignee, priority or due date) and
// refuses the RPCs it doesn't have, beside a current host. The filters its rows can answer apply to
// them; the others leave its rows out with the update line; a scoped bulk never calls it; presets
// come from the current host alone; nothing throws. (`--only inbox-filters-old` in
// scripts/screenshot.mjs checks the same in the browser against the real older plugin.)
import assert from "node:assert/strict";
import { test } from "node:test";
import type { InboxFilterCatalog, InboxListEntry, InboxPreset } from "../shared/contracts.ts";
import { EMPTY_FILTERS, mergePresets, STARTER_PRESETS } from "../shared/inbox-presets.ts";
import { bulkRows, bulkScope, keepMatching, matches, meBySource, NO_FILTERS, quietNotes, setNegated, shownFilters, toggleValue, type FilterRow, type InboxFilters, type OptionContext } from "./inbox-filter.ts";
import { tagRows, toRows } from "./inbox-list.ts";

const NOW = Date.parse("2026-03-12T15:00:00Z");

interface StubHost {
  id: string;
  calls: string[];
  call(rpc: string, input?: unknown): Promise<unknown>;
}

function entry(n: number, extra: Partial<InboxListEntry> = {}): InboxListEntry {
  return {
    issueId: `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`,
    notificationId: `10000000-0000-4000-8000-${String(n).padStart(12, "0")}`,
    commentId: null,
    identifier: `T-${n}`,
    title: `Ticket ${n}`,
    read: n % 2 === 0,
    kind: n % 3 === 0 ? "mentioned" : "new_comment",
    actor: { kind: "member", name: "Priya Shah", emoji: null },
    preview: "Done on staging",
    status: { name: n % 2 ? "In Progress" : "Todo", category: n % 2 ? "in_progress" : "todo" },
    activity: null,
    at: new Date(NOW - n * 60_000).toISOString(),
    snoozedUntil: null,
    ...extra,
  } as InboxListEntry;
}

// The old plugin: its list has none of the new fields, and the new RPCs are unknown to it.
function oldHost(id: string): StubHost {
  const calls: string[] = [];
  return {
    id,
    calls,
    async call(rpc) {
      calls.push(rpc);
      if (rpc === "multica.inbox.list") return [1, 2, 3, 4].map((n) => entry(n));
      throw new Error(`Unknown plugin RPC ${rpc}`);
    },
  };
}

// The current plugin: the new fields and every RPC.
function newHost(id: string): StubHost {
  const calls: string[] = [];
  const catalog: InboxFilterCatalog = { labels: [{ name: "bug", color: "#e5484d" }], projects: [{ name: "Checkout revamp" }], statuses: [{ name: "In Progress", category: "in_progress" }, { name: "Todo", category: "todo" }], me: { kind: "member", id: "m-me" }, actors: [], assignees: [] };
  return {
    id,
    calls,
    async call(rpc) {
      calls.push(rpc);
      if (rpc === "multica.inbox.list") return [5, 6, 7].map((n) => entry(n, { actor: { kind: "member", name: "Sam Rivera", emoji: null, id: "m-sam" }, project: { id: "p1", name: "Checkout revamp" }, labels: n === 5 ? [{ name: "bug", color: "#e5484d" }] : [], assignee: null, priority: "high", dueDate: null }));
      if (rpc === "multica.inbox.filter-options") return catalog;
      if (rpc === "multica.inbox.presets") return [...STARTER_PRESETS];
      if (rpc === "multica.inbox.bulk-rows") return { ok: true };
      throw new Error(`Unknown plugin RPC ${rpc}`);
    },
  };
}

// What the client does with each host, the way inbox-data.ts and inbox-preset-data.ts do: list rows,
// ask for the filter options and presets, keeping what answered and noting what refused.
async function load(hosts: StubHost[]) {
  const rows: FilterRow[] = [];
  const catalogs = new Map<string, InboxFilterCatalog>();
  const legacy = new Set<string>();
  const presetLists: InboxPreset[][] = [];
  for (const host of hosts) {
    rows.push(...tagRows(host.id, toRows((await host.call("multica.inbox.list", { filter: "inbox" })) as InboxListEntry[], NOW)));
    await host.call("multica.inbox.filter-options").then(
      (catalog) => catalogs.set(host.id, catalog as InboxFilterCatalog),
      () => legacy.add(host.id),
    );
    await host.call("multica.inbox.presets").then(
      (list) => presetLists.push(list as InboxPreset[]),
      () => {},
    );
  }
  return { rows, catalogs, legacy, presets: mergePresets(presetLists) };
}

const hostLabel = (key: string) => (key === "build" ? "Build box" : "Laptop");

async function setup() {
  const old = oldHost("build");
  const current = newHost("laptop");
  const loaded = await load([current, old]);
  const context: OptionContext = { sources: ["laptop", "build"], hostLabel, catalogs: loaded.catalogs, now: NOW };
  const shown = (filters: InboxFilters) => {
    const applied = shownFilters(filters, context, loaded.rows);
    return keepMatching(loaded.rows, applied, "inbox", new Set(), NOW, meBySource(loaded.catalogs)).map((row) => `${row.hostId}:${(row as FilterRow & { identifier: string }).identifier}`);
  };
  return { old, current, loaded, context, shown };
}

test("an older host's rows are marked as such, and its refused RPCs leave it out of options and presets", async () => {
  const { loaded } = await setup();
  assert.ok(loaded.rows.filter((row) => row.hostId === "build").every((row) => row.legacy));
  assert.ok(loaded.rows.filter((row) => row.hostId === "laptop").every((row) => !row.legacy));
  assert.deepEqual([...loaded.legacy], ["build"]);
  assert.deepEqual([...loaded.catalogs.keys()], ["laptop"]);
  assert.deepEqual(loaded.presets.map((preset) => preset.id), STARTER_PRESETS.map((preset) => preset.id));
});

test("filters an older host's rows can answer apply to them: Unread, Type, From by name, Status, Agent status, Host", async () => {
  const { shown } = await setup();
  assert.deepEqual(shown({ ...NO_FILTERS, unread: true }), ["laptop:T-5", "laptop:T-7", "build:T-1", "build:T-3"]);
  assert.deepEqual(shown(toggleValue(NO_FILTERS, "type", "mention")), ["laptop:T-6", "build:T-3"]);
  assert.deepEqual(shown(toggleValue(NO_FILTERS, "status", "name:todo")), ["laptop:T-6", "build:T-2", "build:T-4"]);
  assert.deepEqual(shown(toggleValue(NO_FILTERS, "agent", "idle")).length, 7);
  assert.deepEqual(shown(toggleValue(NO_FILTERS, "host", "build")), ["build:T-1", "build:T-2", "build:T-3", "build:T-4"]);
  // A person picked on the older host (by a name kept with the value) matches its rows by name.
  const priya = { ...toggleValue(NO_FILTERS, "from", "build|member:m-priya"), names: { "build|member:m-priya": "Priya Shah" } };
  assert.deepEqual(shown(priya), ["build:T-1", "build:T-2", "build:T-3", "build:T-4"]);
});

test("filters it can't answer leave its rows out, never unfiltered, with the update line", async () => {
  const { shown, loaded, context } = await setup();
  for (const filters of [toggleValue(NO_FILTERS, "label", "name:bug"), setNegated(toggleValue(NO_FILTERS, "label", "name:bug"), "label", true), toggleValue(NO_FILTERS, "priority", "high"), toggleValue(NO_FILTERS, "project", "none"), toggleValue(NO_FILTERS, "assignee", "none"), toggleValue(NO_FILTERS, "dueDate", "none")]) {
    assert.ok(shown(filters).every((key) => key.startsWith("laptop:")), JSON.stringify(filters));
  }
  assert.deepEqual(shown(toggleValue(NO_FILTERS, "label", "name:bug")), ["laptop:T-5"]);
  assert.deepEqual(quietNotes(toggleValue(NO_FILTERS, "label", "name:bug"), loaded.rows, context, loaded.legacy), ["Build box needs a plugin update to filter by label"]);
  assert.deepEqual(quietNotes({ ...NO_FILTERS, unread: true }, loaded.rows, context, loaded.legacy), []);
});

test("a scoped bulk never calls the older host; the current one gets only its matching rows", async () => {
  const { old, current, loaded } = await setup();
  const filtered = loaded.rows.filter((row) => matches(row, { ...EMPTY_FILTERS, unread: true }, "inbox", null, NOW));
  const scope = bulkScope(filtered, loaded.legacy);
  assert.deepEqual(scope.skipped, ["build"]);
  const picked = bulkRows(scope.rows, "read_all");
  // Sent the way inbox-data.ts does: one bulk-rows call per host among the picked rows.
  for (const host of [current, old]) {
    const own = picked.filter((row) => row.hostId === host.id);
    if (own.length) await host.call("multica.inbox.bulk-rows", { action: "read", rows: own.map((row) => ({ issueId: (row as unknown as { issueId: string }).issueId, notificationId: (row as unknown as { notificationId: string }).notificationId })) });
  }
  assert.deepEqual(old.calls.filter((rpc) => rpc === "multica.inbox.bulk-rows"), []);
  assert.deepEqual(current.calls.filter((rpc) => rpc === "multica.inbox.bulk-rows"), ["multica.inbox.bulk-rows"]);
  // Even when the older host's options happened to answer: its rows alone mark it.
  assert.deepEqual(bulkScope(filtered, new Set()).skipped, ["build"]);
});
