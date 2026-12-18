import assert from "node:assert/strict";
import { test } from "node:test";
import { inboxFiltersSchema, type InboxFilterCatalog, type InboxListEntry } from "../shared/contracts.ts";
import {
  activeDimensions,
  bulkConfirmText,
  bulkLabel,
  bulkRows,
  chipLabels,
  chipText,
  clearDimension,
  countText,
  DIMENSIONS,
  filterCount,
  filterSignature,
  isFiltered,
  isFilteredOn,
  keepMatching,
  matches,
  matchScore,
  meBySource,
  NO_FILTERS,
  offeredDimensions,
  options,
  pickValue,
  quietNotes,
  searchOptions,
  setNegated,
  shownFilters,
  toggleValue,
  TYPE_GROUPS,
  typeGroupOf,
  type FilterRow,
  type InboxFilters,
  type OptionContext,
  bulkResultText,
  markReadLabel,
  markReadText,
  shortError,
  sourceList,
} from "./inbox-filter.ts";
import { tagRows, toRows } from "./inbox-list.ts";

// Invented rows on two hosts, "laptop" (Lumen) and "build" (Operations).
const NOW = Date.parse("2026-03-12T15:00:00Z");

function row(over: Partial<FilterRow> & { key: string }): FilterRow {
  return {
    hostId: "laptop",
    connection: null,
    kind: "new_comment",
    unread: true,
    at: "2026-03-12T14:00:00Z",
    actorKind: "member",
    actorId: "m-sam",
    actorName: "Sam Rivera",
    emoji: null,
    project: { id: "p1", name: "Checkout revamp" },
    status: { name: "In Progress", category: "in_progress" },
    activity: null,
    labels: [{ name: "bug", color: "#e5484d" }],
    assignee: { kind: "member", id: "m-me", name: "Alex Kim" },
    priority: "high",
    dueDate: null,
    ...over,
  };
}

const ROWS: FilterRow[] = [
  row({ key: "a" }),
  row({ key: "b", kind: "mentioned", unread: false, actorKind: "agent", actorId: "ag-builder", actorName: "Builder", labels: [], priority: "low" }),
  row({ key: "c", kind: "task_failed", actorKind: "agent", actorId: "ag-builder", actorName: "Builder", activity: { state: "running" }, project: null, labels: [], status: { name: "Done", category: "done" }, assignee: null }),
  row({ key: "d", hostId: "build", kind: "issue_assigned", actorId: "m-ops", actorName: "Priya Shah", project: { id: "p9", name: "checkout revamp " }, labels: [{ name: "Bug", color: "#e5484d" }], assignee: { kind: "member", id: "m-ops-me", name: "Alex Kim" }, at: "2026-02-01T10:00:00Z" }),
  row({ key: "e", kind: "some_future_kind", unread: false, labels: [{ name: "docs", color: "#3e63dd" }], dueDate: "2026-03-10" }),
];

const CATALOGS = new Map<string, InboxFilterCatalog>([
  [
    "laptop",
    {
      labels: [
        { name: "bug", color: "#e5484d" },
        { name: "docs", color: "#3e63dd" },
        { name: "unused", color: "#30a46c" },
      ],
      projects: [{ name: "Checkout revamp" }, { name: "Status page" }],
      statuses: [
        { name: "Todo", category: "todo" },
        { name: "In Progress", category: "in_progress" },
        { name: "Done", category: "done" },
      ],
      me: { kind: "member", id: "m-me" },
      actors: [
        { kind: "member", id: "m-sam", name: "Sam Rivera", emoji: null },
        { kind: "agent", id: "ag-builder", name: "Builder", emoji: "🛠️" },
        { kind: "agent", id: "ag-quiet", name: "Quiet Bot", emoji: null },
      ],
      assignees: [
        { kind: "member", id: "m-me", name: "Alex Kim", emoji: null },
        { kind: "agent", id: "ag-builder", name: "Builder", emoji: "🛠️" },
      ],
    },
  ],
  [
    "build",
    {
      labels: [{ name: "Bug", color: "#e5484d" }],
      projects: [{ name: "Checkout revamp" }],
      statuses: [{ name: "In Progress", category: "in_progress" }],
      me: { kind: "member", id: "m-ops-me" },
      actors: [{ kind: "member", id: "m-ops", name: "Priya Shah", emoji: null }],
      assignees: [{ kind: "member", id: "m-ops-me", name: "Alex Kim", emoji: null }],
    },
  ],
]);

const CONTEXT: OptionContext = { sources: ["laptop", "build"], hostLabel: (key) => (key === "laptop" ? "Laptop" : "Build box"), catalogs: CATALOGS, now: NOW };
const ME = meBySource(CATALOGS);

const keys = (rows: readonly FilterRow[], filters: InboxFilters, tab: "inbox" | "snoozed" | "archived" = "inbox") => rows.filter((item) => matches(item, filters, tab, null, NOW, ME)).map((item) => item.key);
const pick = (filters: InboxFilters, dimension: Parameters<typeof toggleValue>[1], ...values: string[]) => values.reduce((acc, value) => toggleValue(acc, dimension, value), filters);

test("type groups follow Multica's names and order, and a kind nobody mapped is Other", () => {
  assert.deepEqual(
    TYPE_GROUPS.map((item) => item.label),
    ["Mentions", "Comments & reactions", "Assignments & subscriptions", "Reviews", "Issue changes", "Agent runs", "Other"],
  );
  assert.equal(typeGroupOf("mentioned"), "mention");
  assert.equal(typeGroupOf("issue_assigned"), "assign");
  assert.equal(typeGroupOf("task_failed"), "run");
  assert.equal(typeGroupOf("review_requested"), "review");
  assert.equal(typeGroupOf("priority_changed"), "change");
  assert.equal(typeGroupOf("quick_create_done"), "other");
  assert.equal(typeGroupOf("something_new"), "other");
});

test("the menu lists Multica's filters in its order, ours after, Host only with several sources", () => {
  assert.deepEqual(
    DIMENSIONS.map((item) => item.label),
    ["Read state", "Type", "From", "Received", "Status", "Priority", "Agent status", "Project", "Assignee", "Label", "Due date", "Host"],
  );
  assert.ok(!offeredDimensions(1).includes("host"));
  assert.ok(offeredDimensions(2).includes("host"));
});

test("values inside a filter are OR, filters are AND", () => {
  assert.deepEqual(keys(ROWS, pick(NO_FILTERS, "type", "mention", "run")), ["b", "c"]);
  const both = pick(pick(NO_FILTERS, "type", "mention", "run"), "read", "unread");
  assert.deepEqual(keys(ROWS, both), ["c"]);
  assert.deepEqual(keys(ROWS, pick(NO_FILTERS, "type", "other")), ["e"]);
});

test("is not inverts one filter, and clearing its values drops the is not", () => {
  const notBug = setNegated(pick(NO_FILTERS, "label", "name:bug"), "label", true);
  assert.deepEqual(keys(ROWS, notBug), ["b", "c", "e"]);
  assert.equal(chipText("label", ["bug"], true), "Label is not: bug");
  const cleared = toggleValue(notBug, "label", "name:bug");
  assert.deepEqual(cleared.negated, []);
  assert.equal(isFiltered(cleared), false);
  // One-value filters can't be negated.
  assert.equal(setNegated(NO_FILTERS, "read", true), NO_FILTERS);
});

test("labels, projects and statuses match by name on every host, case and spaces aside", () => {
  assert.deepEqual(keys(ROWS, pick(NO_FILTERS, "label", "name:bug")), ["a", "d"]);
  assert.deepEqual(keys(ROWS, pick(NO_FILTERS, "project", "name:checkout revamp")), ["a", "b", "d", "e"]);
  assert.deepEqual(keys(ROWS, pick(NO_FILTERS, "project", "none")), ["c"]);
  assert.deepEqual(keys(ROWS, pick(NO_FILTERS, "status", "name:done")), ["c"]);
});

test("From: People, Agents, or one person of one host", () => {
  assert.deepEqual(keys(ROWS, pick(NO_FILTERS, "from", "agents")), ["b", "c"]);
  assert.deepEqual(keys(ROWS, pick(NO_FILTERS, "from", "people")), ["a", "d", "e"]);
  assert.deepEqual(keys(ROWS, pick(NO_FILTERS, "from", "laptop|agent:ag-builder")), ["b", "c"]);
  assert.deepEqual(keys(ROWS, pick(NO_FILTERS, "from", "build|member:m-ops")), ["d"]);
});

test("Assignee: Me is each host's own user, No assignee, or one person", () => {
  assert.deepEqual(keys(ROWS, pick(NO_FILTERS, "assignee", "me")), ["a", "b", "d", "e"]);
  assert.deepEqual(keys(ROWS, pick(NO_FILTERS, "assignee", "none")), ["c"]);
  assert.deepEqual(keys(ROWS, pick(NO_FILTERS, "assignee", "build|member:m-ops-me")), ["d"]);
});

test("Priority, Agent status, Received and Due date", () => {
  assert.deepEqual(keys(ROWS, pick(NO_FILTERS, "priority", "low")), ["b"]);
  assert.deepEqual(keys(ROWS, toggleValue(NO_FILTERS, "agent", "running")), ["c"]);
  assert.deepEqual(keys(ROWS, toggleValue(NO_FILTERS, "agent", "idle")), ["a", "b", "d", "e"]);
  assert.deepEqual(keys(ROWS, toggleValue(NO_FILTERS, "received", "today")), ["a", "b", "c", "e"]);
  assert.deepEqual(keys(ROWS, toggleValue(NO_FILTERS, "received", "last_30_days")), ["a", "b", "c", "e"]);
  assert.deepEqual(keys(ROWS, pick(NO_FILTERS, "dueDate", "overdue")), ["e"]);
  assert.deepEqual(keys(ROWS, pick(NO_FILTERS, "dueDate", "none")), ["a", "b", "c", "d"]);
  // One-value filters replace their value.
  assert.equal(toggleValue(toggleValue(NO_FILTERS, "received", "today"), "received", "last_7_days").received, "last_7_days");
});

test("Host narrows within the shown hosts", () => {
  assert.deepEqual(keys(ROWS, pick(NO_FILTERS, "host", "build")), ["d"]);
});

test("a tab's rows answer only the filters they can: snoozed rows ignore notification filters", () => {
  const filters = pick(pick(NO_FILTERS, "read", "unread"), "label", "name:docs");
  assert.deepEqual(keys(ROWS, filters, "inbox"), []);
  assert.deepEqual(keys(ROWS, filters, "snoozed"), ["e"]);
  assert.equal(keys(ROWS, toggleValue(NO_FILTERS, "agent", "running"), "archived").length, ROWS.length);
});

test("rows of an older plugin answer Unread, From by name, Status, Agent status and Host, and never pass a filter they can't answer", () => {
  const entry = {
    issueId: "i1",
    notificationId: "n1",
    commentId: null,
    identifier: "OPS-1",
    title: "Rotate the certificates",
    read: false,
    kind: "new_comment",
    actor: { kind: "member", name: "Priya Shah", emoji: null },
    preview: "Done on staging",
    status: { name: "Todo", category: "todo" },
    activity: null,
    at: "2026-03-12T12:00:00Z",
    snoozedUntil: null,
  } as unknown as InboxListEntry;
  const [old] = tagRows("build", toRows([entry], NOW));
  assert.equal(old!.legacy, true);
  const one = [old!];
  assert.deepEqual(keys(one, pick(NO_FILTERS, "read", "unread")), [old!.key]);
  assert.deepEqual(keys(one, pick(NO_FILTERS, "status", "name:todo")), [old!.key]);
  assert.deepEqual(keys(one, toggleValue(NO_FILTERS, "agent", "idle")), [old!.key]);
  assert.deepEqual(keys(one, pick(NO_FILTERS, "host", "build")), [old!.key]);
  // A person picked from the catalog (by id) matches the old row by the name stored with it.
  const priya = pickValue(NO_FILTERS, "from", { value: "build|member:m-ops", label: "Priya Shah", actor: { name: "Priya Shah", kind: "member", emoji: null } });
  assert.deepEqual(keys(one, priya), [old!.key]);
  for (const filters of [pick(NO_FILTERS, "label", "name:bug"), setNegated(pick(NO_FILTERS, "label", "name:bug"), "label", true), pick(NO_FILTERS, "priority", "none"), pick(NO_FILTERS, "project", "none"), pick(NO_FILTERS, "assignee", "none"), pick(NO_FILTERS, "dueDate", "none")]) {
    assert.deepEqual(keys(one, filters), [], JSON.stringify(filters));
  }
  const notes = quietNotes(pick(NO_FILTERS, "label", "name:bug"), one, CONTEXT, new Set());
  assert.deepEqual(notes, ["Build box needs a plugin update to filter by label"]);
});

test("a row that matched stays while the list is open; archive and snooze still take it", () => {
  const filters = pick(NO_FILTERS, "read", "unread");
  const kept = new Set<string>();
  assert.deepEqual(keepMatching(ROWS, filters, "inbox", kept, NOW, ME).map((item) => item.key), ["a", "c", "d"]);
  const read = ROWS.map((item) => (item.key === "a" ? { ...item, unread: false } : item));
  assert.deepEqual(keepMatching(read, filters, "inbox", kept, NOW, ME).map((item) => item.key), ["a", "c", "d"]);
  const archived = read.filter((item) => item.key !== "a");
  assert.deepEqual(keepMatching(archived, filters, "inbox", kept, NOW, ME).map((item) => item.key), ["c", "d"]);
  // A fresh list (another filter, or reopened) starts over.
  assert.deepEqual(keepMatching(read, filters, "inbox", new Set(), NOW, ME).map((item) => item.key), ["c", "d"]);
});

test("options: the workspace's full sets, values with matches first and the rest at 0", () => {
  const labels = options(ROWS, NO_FILTERS, "label", "inbox", CONTEXT);
  assert.deepEqual(
    labels.map((item) => [item.label, item.count]),
    [
      ["bug", 2],
      ["docs", 1],
      ["unused", 0],
    ],
  );
  assert.equal(labels.find((item) => item.label === "unused")!.color, "#30a46c");
  // "bug" exists on both hosts (merged by name, "Bug" on one); "docs" only on Laptop: a host tag.
  assert.equal(labels.find((item) => item.label === "bug")!.sources, undefined);
  assert.deepEqual(labels.find((item) => item.label === "docs")!.sources, ["laptop"]);
  const statuses = options(ROWS, NO_FILTERS, "status", "inbox", CONTEXT).map((item) => item.label);
  assert.deepEqual(statuses, ["In Progress", "Done", "Todo"]);
  const from = options(ROWS, NO_FILTERS, "from", "inbox", CONTEXT);
  assert.deepEqual(
    from.slice(0, 2).map((item) => [item.label, item.count]),
    [
      ["People", 3],
      ["Agents", 2],
    ],
  );
  const quiet = from.find((item) => item.label === "Quiet Bot")!;
  assert.equal(quiet.count, 0);
  assert.equal(quiet.actor?.kind, "agent");
  assert.deepEqual(quiet.sources, ["laptop"]);
  assert.equal(from.find((item) => item.label === "Builder")!.actor?.emoji, "🛠️");
  // Two "Alex Kim" on two hosts stay two, each with its host.
  const assignees = options(ROWS, NO_FILTERS, "assignee", "inbox", CONTEXT);
  const alex = assignees.filter((item) => item.label === "Alex Kim");
  assert.equal(alex.length, 2);
  assert.deepEqual(alex.map((item) => item.sources).sort(), [["build"], ["laptop"]]);
  assert.equal(assignees.find((item) => item.value === "me")!.count, 4);
});

test("counts are what the list would show with that value picked and the other filters as they are", () => {
  const filters = pick(NO_FILTERS, "type", "mention");
  const types = options(ROWS, filters, "type", "inbox", CONTEXT);
  assert.equal(types.find((item) => item.value === "comment")!.count, 1);
  const unread = options(ROWS, filters, "read", "inbox", CONTEXT);
  assert.equal(unread[0]!.count, 0);
});

test("type-ahead searches every filter: whole start, then word start, then inside", () => {
  assert.equal(matchScore("Builder", "bui"), 0);
  assert.equal(matchScore("Quiet Bot", "bot"), 1);
  assert.equal(matchScore("Robot", "bot"), 2);
  assert.equal(matchScore("Robot", "xyz"), null);
  assert.equal(matchScore("Robot", "  "), null);
  const groups = (["from", "label", "assignee", "project"] as const).map((dimension) => ({ dimension, options: options(ROWS, NO_FILTERS, dimension, "inbox", CONTEXT) }));
  const hits = searchOptions(groups, "BU");
  assert.deepEqual(
    hits.map((hit) => `${hit.dimension}:${hit.option.label}`),
    ["from:Builder", "label:bug", "assignee:Builder"],
  );
});

test("a filter for a host not shown, or a name no shown host has, is ignored but kept", () => {
  const filters = pick(pick(NO_FILTERS, "from", "build|member:m-ops"), "label", "name:gone");
  const one: OptionContext = { ...CONTEXT, sources: ["laptop"] };
  const shown = shownFilters(filters, one, ROWS);
  assert.deepEqual(shown.from, []);
  assert.deepEqual(shown.labels, []);
  assert.deepEqual(filters.from, ["build|member:m-ops"]);
  // Until every shown host has answered, a name might still exist: kept.
  assert.deepEqual(shownFilters(filters, { sources: ["laptop", "other"], catalogs: CATALOGS }, ROWS).labels, ["name:gone"]);
  // Nothing to ignore: the same object, so memos hold.
  const fine = pick(NO_FILTERS, "label", "name:bug");
  assert.equal(shownFilters(fine, CONTEXT, ROWS), fine);
});

test("quiet notes say which host has no such value", () => {
  const notes = quietNotes(pick(NO_FILTERS, "label", "name:docs"), ROWS, CONTEXT, new Set());
  assert.deepEqual(notes, ["Build box has no label “docs”"]);
  assert.deepEqual(quietNotes(pick(NO_FILTERS, "label", "name:bug"), ROWS, CONTEXT, new Set()), []);
  assert.deepEqual(quietNotes(pick(NO_FILTERS, "project", "name:status page"), ROWS, CONTEXT, new Set()), ["Build box has no project “status page”"]);
  assert.deepEqual(quietNotes(pick(NO_FILTERS, "priority", "high"), ROWS, CONTEXT, new Set(["build"])), ["Build box needs a plugin update to filter by priority"]);
});

test("chips: one per filter, named, with a count of the rest; persons keep their names", () => {
  const filters = pickValue(pick(NO_FILTERS, "type", "mention", "assign"), "from", { value: "laptop|agent:ag-builder", label: "Builder", actor: { name: "Builder", kind: "agent", emoji: null } });
  assert.deepEqual(activeDimensions(filters), ["type", "from"]);
  assert.equal(filterCount(filters), 2);
  const types = options(ROWS, filters, "type", "inbox", CONTEXT);
  assert.equal(chipText("type", chipLabels(filters, "type", types)), "Type: Mentions +1");
  // Offered nowhere now (its host hidden): its stored name still reads.
  assert.deepEqual(chipLabels(filters, "from", []), ["Builder"]);
  assert.equal(filters.names["laptop|agent:ag-builder"], "Builder");
  assert.deepEqual(clearDimension(filters, "type").types, []);
});

test("the signature is the same for the same filters in any order", () => {
  const a = pick(NO_FILTERS, "type", "mention", "run");
  const b = pick(NO_FILTERS, "type", "run", "mention");
  assert.equal(filterSignature(a), filterSignature(b));
  assert.notEqual(filterSignature(a), filterSignature(setNegated(a, "type", true)));
  assert.equal(filterSignature(NO_FILTERS), "");
});

test("bulk actions take the matching rows only, by the whole-inbox rules", () => {
  const shown = ROWS.filter((item) => item.hostId === "laptop");
  assert.deepEqual(bulkRows(shown, "read_all").map((item) => item.key), ["a", "c"]);
  assert.deepEqual(bulkRows(shown, "archive_read").map((item) => item.key), ["b", "e"]);
  assert.deepEqual(bulkRows(shown, "archive_completed").map((item) => item.key), ["c"]);
  assert.equal(bulkRows(shown, "archive_all").length, 4);
  assert.equal(bulkLabel("archive_all", 12), "Archive 12 matching");
  assert.equal(bulkLabel("read_all", 3), "Mark 3 matching as read");
  assert.match(bulkConfirmText(12, true), /^Archive 12 matching notifications\?/);
  assert.match(bulkConfirmText(1, false), /^Archive all 1 notification\?/);
  assert.equal(countText(3, 40), "3 of 40");
});

test("filters round-trip through the stored schema", () => {
  const filters = setNegated(pick(pick(NO_FILTERS, "label", "name:bug"), "type", "run"), "label", true);
  assert.deepEqual(inboxFiltersSchema.parse(JSON.parse(JSON.stringify(filters))), filters);
});

test("isFilteredOn: Unread and the other filters a snoozed row lacks don't narrow the Snoozed tab (issue #151)", () => {
  const unread = { ...NO_FILTERS, unread: true };
  assert.equal(isFilteredOn(unread, "inbox"), true);
  assert.equal(isFilteredOn(unread, "archived"), true);
  assert.equal(isFilteredOn(unread, "snoozed"), false);
  assert.equal(isFilteredOn(pick(NO_FILTERS, "type", "mentions"), "snoozed"), false);
  assert.equal(isFilteredOn(pick(unread, "label", "name:bug"), "snoozed"), true);
  assert.equal(isFilteredOn(NO_FILTERS, "inbox"), false);
});

test("the Updates read action counts eligible rows and names where they are (SWE-1677)", () => {
  assert.equal(sourceList([]), "");
  assert.equal(sourceList(["Laptop", "Laptop"]), "Laptop");
  assert.equal(sourceList(["Laptop", "Build box"]), "Laptop and Build box");
  assert.equal(sourceList(["Laptop", "Build box", "Desk"]), "Laptop, Build box and Desk");
  assert.equal(markReadText(2), "Mark 2 read");
  assert.equal(markReadText(0), "All read");
  assert.equal(markReadLabel(1, ["Laptop"]), "Mark 1 update as read on Laptop");
  assert.equal(markReadLabel(4, ["Laptop", "Build box"]), "Mark 4 updates as read on Laptop and Build box");
  assert.equal(markReadLabel(0, ["Laptop"]), "No unread updates to mark as read");
});

test("a scoped bulk result keeps successes and names the source that failed (SWE-1677)", () => {
  assert.equal(bulkResultText("read", [{ source: "Laptop", count: 2, ok: true }]), "Marked 2 read on Laptop.");
  assert.equal(
    bulkResultText("read", [{ source: "Laptop", count: 2, ok: true }, { source: "Build box", count: 3, ok: false }], true),
    "Marked 2 read on Laptop. Couldn't update 3 on Build box; they stay unread. Read rows stay listed until you leave this view.",
  );
  assert.equal(bulkResultText("read", [{ source: "Build box", count: 1, ok: false }], true), "Couldn't update 1 on Build box; it stays unread.");
  assert.equal(bulkResultText("archive", [{ source: "Laptop", count: 3, ok: true }]), "Archived 3 on Laptop.");
  assert.equal(
    bulkResultText("archive", [{ source: "Build box", count: 2, ok: false, error: "inbox archive failed:\n  permission denied." }]),
    "Couldn't update 2 on Build box (inbox archive failed: permission denied); they stay in the inbox.",
  );
});

test("a failed source's reason is one short line (SWE-1677)", () => {
  assert.equal(shortError("Request failed: Plugin RPC timed out: multica.multica.inbox.bulk-rows requestType=plugin.rpc.invoke.request code=handler_error"), "Plugin RPC timed out");
  assert.equal(shortError("inbox read failed:\n  permission denied."), "inbox read failed: permission denied");
  assert.equal(shortError("x".repeat(120)).length, 80);
});
