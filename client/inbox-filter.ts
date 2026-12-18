// Inbox filters (issue #138): what narrows the list, without React, so it is tested. Kept free of the
// inbox's own types so the board could take the same model and menu later.
//
// A superset of Multica's own inbox filters, with its names and order: Read state, Type, From,
// Received, then the ticket's Status, Priority, Agent status, Project, Assignee, Label and Due date,
// each list able to say "is" or "is not". Ours after them: Host, when the list merges several. They
// narrow whichever tab is shown, over the rows already loaded (no Multica call per change). Several
// values inside one filter are OR; filters combine with AND. The values offered are the workspace's
// (every label, project, status, person and agent on the shown connections, inbox-data's catalog),
// not only those in the rows, so a filter or preset can be built before anything matches it.
import type { InboxFilterCatalog, InboxFilters } from "../shared/contracts.ts";
import { EMPTY_FILTERS } from "../shared/inbox-presets.ts";
import { sourceKey } from "./source-key.ts";

export type { InboxFilters };

export const NO_FILTERS: InboxFilters = EMPTY_FILTERS;

// --- Type: Multica's notification kinds in groups --------------------------------------------------

export type TypeGroup = "mention" | "comment" | "assign" | "review" | "change" | "run" | "other";

// Multica's groups, names and order; "Other" (Multica's "System") also takes any kind nobody mapped.
export const TYPE_GROUPS: readonly { value: TypeGroup; label: string }[] = [
  { value: "mention", label: "Mentions" },
  { value: "comment", label: "Comments & reactions" },
  { value: "assign", label: "Assignments & subscriptions" },
  { value: "review", label: "Reviews" },
  { value: "change", label: "Issue changes" },
  { value: "run", label: "Agent runs" },
  { value: "other", label: "Other" },
];

// Multica's kinds (current and older ones still in old inboxes) and a local connection's
// (server/local-inbox.ts). Anything else is "other", so nothing disappears behind a filter nobody
// can pick.
const KIND_GROUP: Readonly<Record<string, TypeGroup>> = {
  mentioned: "mention",
  doc_mentioned: "mention",
  issue_assigned: "assign",
  assigned: "assign",
  unassigned: "assign",
  assignee_changed: "assign",
  reassigned: "assign",
  issue_subscribed: "assign",
  new_comment: "comment",
  comment: "comment",
  reply: "comment",
  comment_reply: "comment",
  doc_comment: "comment",
  reaction_added: "comment",
  status_changed: "change",
  priority_changed: "change",
  due_date_changed: "change",
  start_date_changed: "change",
  issue_created: "change",
  children_done: "change",
  blockers_done: "change",
  task_completed: "run",
  task_failed: "run",
  agent_blocked: "run",
  agent_completed: "run",
  agent_finished: "run",
  agent_failed: "run",
  agent_question: "run",
  permission_requested: "run",
  review_requested: "review",
  pr_review: "review",
  pr_checks_failed: "review",
};

export function typeGroupOf(kind: string): TypeGroup {
  return KIND_GROUP[kind] ?? "other";
}

// --- Dimensions ----------------------------------------------------------------------------------

export type Dimension = "read" | "type" | "from" | "received" | "status" | "priority" | "agent" | "project" | "assignee" | "label" | "dueDate" | "host";

// Menu order: Multica's notification filters, its issue filters, then ours.
export const DIMENSIONS: readonly { value: Dimension; label: string; icon: string; section: "notification" | "issue" | "list" }[] = [
  { value: "read", label: "Read state", icon: "Mail", section: "notification" },
  { value: "type", label: "Type", icon: "Inbox", section: "notification" },
  { value: "from", label: "From", icon: "UserRound", section: "notification" },
  { value: "received", label: "Received", icon: "Clock", section: "notification" },
  { value: "status", label: "Status", icon: "CircleDashed", section: "issue" },
  { value: "priority", label: "Priority", icon: "SignalHigh", section: "issue" },
  { value: "agent", label: "Agent status", icon: "Bot", section: "issue" },
  { value: "project", label: "Project", icon: "FolderKanban", section: "issue" },
  { value: "assignee", label: "Assignee", icon: "User", section: "issue" },
  { value: "label", label: "Label", icon: "Tag", section: "issue" },
  { value: "dueDate", label: "Due date", icon: "CalendarClock", section: "issue" },
  { value: "host", label: "Host", icon: "Server", section: "list" },
];

export const DIMENSION_LABELS = Object.fromEntries(DIMENSIONS.map((item) => [item.value, item.label])) as Record<Dimension, string>;

type ListField = "types" | "from" | "statuses" | "priorities" | "projects" | "assignees" | "labels" | "dueDates" | "hosts";
const FIELD: Partial<Record<Dimension, ListField>> = { type: "types", from: "from", status: "statuses", priority: "priorities", project: "projects", assignee: "assignees", label: "labels", dueDate: "dueDates", host: "hosts" };

// The list filters, which can be "is not" (Multica's, plus Host). Read state, Received and Agent
// status hold one value.
export function negatable(dimension: Dimension): boolean {
  return FIELD[dimension] !== undefined;
}

export function valuesOf(filters: InboxFilters, dimension: Dimension): readonly string[] {
  if (dimension === "read") return filters.unread ? ["unread"] : [];
  if (dimension === "received") return filters.received ? [filters.received] : [];
  if (dimension === "agent") return filters.agent ? [filters.agent] : [];
  return filters[FIELD[dimension]!];
}

export function isNegated(filters: InboxFilters, dimension: Dimension): boolean {
  return negatable(dimension) && filters.negated.includes(dimension);
}

// The filters with something picked, in menu order (Read state included).
export function activeDimensions(filters: InboxFilters): Dimension[] {
  return DIMENSIONS.map((item) => item.value).filter((dimension) => valuesOf(filters, dimension).length > 0);
}

export function isFiltered(filters: InboxFilters): boolean {
  return activeDimensions(filters).length > 0;
}

// Whether the filters narrow this tab (issue #151): on Snoozed, Unread and the others a snoozed row
// lacks are kept for the Inbox tab but filter nothing, so there is no "n of m" for them.
export function isFilteredOn(filters: InboxFilters, tab: Tab): boolean {
  return activeDimensions(filters).some((dimension) => appliesOn(tab, dimension));
}

// How many filters are on: the switcher's count, one per chip (Unread counts too).
export function filterCount(filters: InboxFilters): number {
  return activeDimensions(filters).length;
}

// Picks or unpicks one value. Read state, Received and Agent status hold one value at a time.
export function toggleValue(filters: InboxFilters, dimension: Dimension, value: string): InboxFilters {
  if (dimension === "read") return { ...filters, unread: !filters.unread };
  if (dimension === "received") return { ...filters, received: filters.received === value ? null : (value as InboxFilters["received"]) };
  if (dimension === "agent") return { ...filters, agent: filters.agent === value ? null : (value as InboxFilters["agent"]) };
  const field = FIELD[dimension]!;
  const current = filters[field];
  const next = { ...filters, [field]: current.includes(value) ? current.filter((item) => item !== value) : [...current, value] };
  // Nothing left picked: "is not" goes with it, as in Multica.
  return next[field].length ? next : { ...next, negated: next.negated.filter((item) => item !== dimension) };
}

export function setNegated(filters: InboxFilters, dimension: Dimension, negated: boolean): InboxFilters {
  if (!negatable(dimension)) return filters;
  const others = filters.negated.filter((item) => item !== dimension);
  return { ...filters, negated: negated ? [...others, dimension] : others };
}

export function clearDimension(filters: InboxFilters, dimension: Dimension): InboxFilters {
  if (dimension === "read") return { ...filters, unread: false };
  if (dimension === "received") return { ...filters, received: null };
  if (dimension === "agent") return { ...filters, agent: null };
  return { ...filters, [FIELD[dimension]!]: [], negated: filters.negated.filter((item) => item !== dimension) };
}

// A stable text for "the same filters", for list ids and memo keys.
export function filterSignature(filters: InboxFilters): string {
  if (!isFiltered(filters)) return "";
  return DIMENSIONS.map(({ value }) => `${[...valuesOf(filters, value)].sort().join(",")}${isNegated(filters, value) ? "!" : ""}`).join("|");
}

// --- Rows ----------------------------------------------------------------------------------------

// The row fields the filters read (client/inbox-list.ts HostRow has them all).
export interface FilterRow {
  key: string;
  hostId: string;
  connection: string | null;
  kind: string;
  unread: boolean;
  // When the notification arrived (ISO).
  at: string;
  actorKind: "agent" | "member";
  actorId: string | null;
  actorName: string;
  emoji?: string | null;
  project: { id: string; name: string } | null;
  status: { name: string; category: string } | null;
  activity: { state: string } | null;
  labels?: readonly { name: string; color: string }[];
  assignee?: { kind: "agent" | "member"; id: string; name: string } | null;
  priority?: string;
  dueDate?: string | null;
  // From a host on an older plugin: no labels, assignee, priority, project or due date (and perhaps no
  // actor id). Filters those rows can't answer leave them out (never unfiltered rows in a filtered list).
  legacy?: boolean;
}

// What an older host's rows can't answer.
export const NEEDS_NEW_ROWS: readonly Dimension[] = ["priority", "project", "assignee", "label", "dueDate"];

export type Tab = "inbox" | "snoozed" | "archived";

// Which filters a tab's rows can answer. A snoozed row is the ticket (Multica lists snoozed tickets,
// not their notifications: no kind, actor, time or read state), and only the Inbox tab knows who is
// working.
export function appliesOn(tab: Tab, dimension: Dimension): boolean {
  if (tab === "snoozed") return !["read", "type", "from", "received", "agent"].includes(dimension);
  if (tab === "archived") return dimension !== "agent";
  return true;
}

const personValue = (row: Pick<FilterRow, "hostId" | "connection">, kind: string, id: string) => `${sourceKey(row)}|${kind}:${id}`;

export function actorKey(row: Pick<FilterRow, "hostId" | "connection" | "actorKind" | "actorId" | "actorName">): string {
  return personValue(row, row.actorKind, row.actorId ?? `name:${row.actorName}`);
}

export const nameValue = (name: string) => `name:${name.trim().toLowerCase()}`;

export function isRunning(row: Pick<FilterRow, "activity">): boolean {
  return row.activity?.state === "running" || row.activity?.state === "queued";
}

const DAY_MS = 86_400_000;

// Local calendar days since the epoch, for Received and Due date.
function dayOf(time: number): number {
  const date = new Date(time);
  return Math.floor((time - date.getTimezoneOffset() * 60_000) / DAY_MS);
}

function dueDay(due: string): number | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(due);
  if (!match) return null;
  return Math.floor(Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3])) / DAY_MS);
}

// What a row holds in one dimension. `now` decides Received and Due date.
export function rowValues(row: FilterRow, dimension: Dimension, now = Date.now()): string[] {
  switch (dimension) {
    case "read":
      return row.unread ? ["unread"] : [];
    case "type":
      return [typeGroupOf(row.kind)];
    case "from":
      return [row.actorKind === "agent" ? "agents" : "people", actorKey(row)];
    case "received": {
      const days = dayOf(now) - dayOf(Date.parse(row.at));
      if (!Number.isFinite(days)) return [];
      return [...(days < 1 ? ["today"] : []), ...(days < 7 ? ["last_7_days"] : []), ...(days < 30 ? ["last_30_days"] : [])];
    }
    case "status":
      return [row.status ? nameValue(row.status.name) : "none"];
    case "priority":
      return [row.priority || "none"];
    case "agent":
      return [isRunning(row) ? "running" : "idle"];
    case "project":
      return [row.project ? nameValue(row.project.name) : "none"];
    case "assignee":
      return [row.assignee ? personValue(row, row.assignee.kind, row.assignee.id) : "none"];
    case "label":
      return (row.labels ?? []).map((label) => nameValue(label.name));
    case "dueDate": {
      if (!row.dueDate) return ["none"];
      const due = dueDay(row.dueDate);
      const today = dayOf(now);
      if (due === null) return ["none"];
      const monday = today - ((new Date(now).getDay() + 6) % 7);
      return [...(due < today ? ["overdue"] : []), ...(due === today ? ["today"] : []), ...(due >= monday && due < monday + 7 ? ["this_week"] : []), ...(due >= today && due < today + 7 ? ["next_7_days"] : [])];
    }
    case "host":
      return [sourceKey(row)];
  }
}

// Per source: its own user ("Me"), from its catalog.
export type MeBySource = ReadonlyMap<string, { kind: string; id: string } | null | undefined>;

function matchesDimension(row: FilterRow, filters: InboxFilters, dimension: Dimension, tab: Tab, now: number, me?: MeBySource): boolean {
  if (!appliesOn(tab, dimension)) return true;
  const wanted = valuesOf(filters, dimension);
  if (wanted.length === 0) return true;
  if (row.legacy && NEEDS_NEW_ROWS.includes(dimension)) return false;
  const values = rowValues(row, dimension, now);
  let hit = values.some((value) => wanted.includes(value));
  if (!hit && dimension === "assignee" && wanted.includes("me") && row.assignee) {
    const mine = me?.get(sourceKey(row));
    hit = Boolean(mine && mine.kind === row.assignee.kind && mine.id === row.assignee.id);
  }
  // A row without an actor id (an older host) matches a picked person of its own host by name.
  if (!hit && dimension === "from" && !row.actorId) {
    const prefix = `${sourceKey(row)}|${row.actorKind}:`;
    hit = wanted.some((value) => value.startsWith(prefix) && filters.names[value] === row.actorName);
  }
  return isNegated(filters, dimension) ? !hit : hit;
}

export function matches(row: FilterRow, filters: InboxFilters, tab: Tab, except: Dimension | null = null, now = Date.now(), me?: MeBySource): boolean {
  return DIMENSIONS.every(({ value }) => value === except || matchesDimension(row, filters, value, tab, now, me));
}

// The rows to show, keeping a row that matched earlier while the list is open (`kept`, updated here):
// a live update that makes it stop matching (it was read, its status moved) doesn't pull it from under
// the reader. Archived or snoozed rows leave the tab's rows anyway, so they still go.
export function keepMatching<Row extends FilterRow>(rows: readonly Row[], filters: InboxFilters, tab: Tab, kept: Set<string>, now = Date.now(), me?: MeBySource): Row[] {
  if (!isFiltered(filters)) return [...rows];
  return rows.filter((row) => {
    if (matches(row, filters, tab, null, now, me)) {
      kept.add(row.key);
      return true;
    }
    return kept.has(row.key);
  });
}

// --- What the shown connections offer -------------------------------------------------------------

export interface OptionContext {
  // The shown sources' keys, and a host's name for one (the Host filter, and the tag on a person or
  // agent when several are shown).
  sources: readonly string[];
  hostLabel(key: string): string;
  // Each shown source's workspace lists, by source key; a source not answered yet is missing.
  catalogs: ReadonlyMap<string, InboxFilterCatalog>;
  now?: number;
}

export function meBySource(catalogs: ReadonlyMap<string, InboxFilterCatalog>): MeBySource {
  return new Map([...catalogs].map(([source, catalog]) => [source, catalog.me ?? null]));
}

// The filter as it applies to the shown sources: a person, agent or host of a connection not shown,
// or a label or project none of the shown connections has (once they have all answered), is left
// out while that is so. It is never deleted: a preset keeps it for when it applies again.
export function shownFilters(filters: InboxFilters, context: Pick<OptionContext, "sources" | "catalogs">, rows: readonly FilterRow[] = []): InboxFilters {
  const { sources, catalogs } = context;
  const sourceOk = (value: string) => {
    const bar = value.indexOf("|");
    return bar === -1 || sources.includes(value.slice(0, bar));
  };
  const complete = sources.length > 0 && sources.every((source) => catalogs.has(source));
  const named = (dimension: "project" | "label", list: readonly string[]) => {
    if (!complete) return [...list];
    const known = new Set<string>(["none"]);
    for (const catalog of catalogs.values()) for (const item of dimension === "project" ? catalog.projects : catalog.labels) known.add(nameValue(item.name));
    // A name nobody has now is still kept (it may come back); while nobody has it, it can match nothing.
    for (const row of rows) for (const value of rowValues(row, dimension)) known.add(value);
    return list.filter((value) => known.has(value));
  };
  const next: InboxFilters = {
    ...filters,
    from: filters.from.filter(sourceOk),
    assignees: filters.assignees.filter(sourceOk),
    hosts: filters.hosts.filter((value) => sources.includes(value)),
    projects: named("project", filters.projects),
    labels: named("label", filters.labels),
  };
  const same = (["from", "assignees", "hosts", "projects", "labels"] as const).every((field) => next[field].length === filters[field].length);
  if (same) return filters;
  return { ...next, negated: next.negated.filter((dimension) => valuesOf(next, dimension as Dimension).length > 0) };
}

// --- The menu's options --------------------------------------------------------------------------

export interface FilterOption {
  value: string;
  label: string;
  // How many rows the list would show with this value picked (and the other filters as they are).
  count: number;
  selected: boolean;
  // A label's colour.
  color?: string;
  // A person or agent, for its avatar; `host` names its host when several are shown.
  actor?: { name: string; kind: "agent" | "member"; emoji: string | null };
  host?: string;
  // A status's category, for its icon.
  category?: string;
  // The sources that have this value, when that isn't every shown one (their host tags).
  sources?: string[];
}

const STATUS_ORDER = ["backlog", "todo", "in_progress", "in_review", "blocked", "done", "cancelled"];
const STATUS_LABELS: Record<string, string> = { backlog: "Backlog", todo: "Todo", in_progress: "In Progress", in_review: "In Review", blocked: "Blocked", done: "Done", cancelled: "Cancelled", none: "No status" };
const FIXED: Partial<Record<Dimension, readonly { value: string; label: string }[]>> = {
  read: [{ value: "unread", label: "Unread" }],
  received: [
    { value: "today", label: "Today" },
    { value: "last_7_days", label: "Last 7 days" },
    { value: "last_30_days", label: "Last 30 days" },
  ],
  priority: [
    { value: "urgent", label: "Urgent" },
    { value: "high", label: "High" },
    { value: "medium", label: "Medium" },
    { value: "low", label: "Low" },
    { value: "none", label: "No priority" },
  ],
  agent: [
    { value: "running", label: "Running" },
    { value: "idle", label: "Idle" },
  ],
  dueDate: [
    { value: "overdue", label: "Overdue" },
    { value: "today", label: "Due today" },
    { value: "this_week", label: "Due this week" },
    { value: "next_7_days", label: "Due in the next 7 days" },
    { value: "none", label: "No due date" },
  ],
};

interface Candidate {
  value: string;
  label: string;
  color?: string;
  actor?: FilterOption["actor"];
  host?: string;
  category?: string;
  sources?: Set<string>;
}

// People and agents of each shown source (its catalog, then anyone in the rows), one per id and
// connection; same-named ones on two connections stay two, each with its host.
function people(rows: readonly FilterRow[], context: OptionContext, field: "actors" | "assignees"): Candidate[] {
  const found = new Map<string, Candidate>();
  const add = (source: string, kind: "agent" | "member", id: string, name: string, emoji: string | null) => {
    const value = `${source}|${kind}:${id}`;
    const known = found.get(value);
    if (known) {
      if (emoji && !known.actor?.emoji) known.actor = { name: known.label, kind, emoji };
      return;
    }
    found.set(value, { value, label: name, actor: { name, kind, emoji }, sources: new Set([source]) });
  };
  for (const source of context.sources) for (const person of context.catalogs.get(source)?.[field] ?? []) add(source, person.kind, person.id, person.name, person.emoji);
  for (const row of rows) {
    const source = sourceKey(row);
    if (field === "actors") add(source, row.actorKind, row.actorId ?? `name:${row.actorName}`, row.actorName, row.emoji ?? null);
    else if (row.assignee) add(source, row.assignee.kind, row.assignee.id, row.assignee.name, null);
  }
  return [...found.values()].sort((a, b) => (a.actor!.kind === b.actor!.kind ? a.label.localeCompare(b.label) : a.actor!.kind === "member" ? -1 : 1));
}

// Labels, projects or statuses of every shown source and the rows, one per name, each knowing which
// sources have it.
function byName(rows: readonly FilterRow[], context: OptionContext, dimension: "label" | "project" | "status"): Candidate[] {
  const found = new Map<string, Candidate>();
  const add = (source: string, name: string, extra: { color?: string; category?: string } = {}) => {
    const value = nameValue(name);
    const known = found.get(value) ?? { value, label: name.trim(), sources: new Set<string>(), ...(extra.color ? { color: extra.color } : {}), ...(extra.category ? { category: extra.category } : {}) };
    known.sources!.add(source);
    found.set(value, known);
  };
  for (const [source, catalog] of context.catalogs) {
    if (!context.sources.includes(source)) continue;
    if (dimension === "label") for (const label of catalog.labels) add(source, label.name, { color: label.color });
    else if (dimension === "project") for (const project of catalog.projects) add(source, project.name);
    else for (const status of catalog.statuses) add(source, status.name, { category: status.category });
  }
  for (const row of rows) {
    const source = sourceKey(row);
    if (dimension === "label") for (const label of row.labels ?? []) add(source, label.name, { color: label.color });
    else if (dimension === "project") row.project && add(source, row.project.name);
    else if (row.status) add(source, row.status.name, { category: row.status.category });
  }
  const list = [...found.values()];
  if (dimension !== "status") return list.sort((a, b) => a.label.localeCompare(b.label));
  const rank = (category = "") => (STATUS_ORDER.indexOf(category) === -1 ? STATUS_ORDER.length : STATUS_ORDER.indexOf(category));
  return list.sort((a, b) => rank(a.category) - rank(b.category) || a.label.localeCompare(b.label));
}

function candidates(rows: readonly FilterRow[], dimension: Dimension, context: OptionContext): Candidate[] {
  const fixed = FIXED[dimension];
  if (fixed) return [...fixed];
  switch (dimension) {
    case "type":
      return [...TYPE_GROUPS];
    case "from":
      return [{ value: "people", label: "People" }, { value: "agents", label: "Agents" }, ...people(rows, context, "actors")];
    case "status":
      return byName(rows, context, "status");
    case "project":
      return [...byName(rows, context, "project"), { value: "none", label: "No project" }];
    case "assignee":
      return [{ value: "me", label: "Me" }, { value: "none", label: "No assignee" }, ...people(rows, context, "assignees")];
    case "label":
      return byName(rows, context, "label");
    case "host":
      return context.sources.map((value) => ({ value, label: context.hostLabel(value) }));
    default:
      return [];
  }
}

// The values one filter offers: the workspace's, plus any picked. Those with matches in the tab come
// first with their counts; the rest follow with 0.
export function options(rows: readonly FilterRow[], filters: InboxFilters, dimension: Dimension, tab: Tab, context: OptionContext): FilterOption[] {
  const now = context.now ?? Date.now();
  const me = meBySource(context.catalogs);
  const others = rows.filter((row) => matches(row, filters, tab, dimension, now, me));
  const counts = new Map<string, number>();
  for (const row of others) {
    const values = new Set(rowValues(row, dimension, now));
    if (dimension === "assignee" && row.assignee) {
      const mine = me.get(sourceKey(row));
      if (mine && mine.kind === row.assignee.kind && mine.id === row.assignee.id) values.add("me");
    }
    for (const value of values) counts.set(value, (counts.get(value) ?? 0) + 1);
  }
  const picked = valuesOf(filters, dimension);
  const list = candidates(rows, dimension, context);
  const known = new Set(list.map((item) => item.value));
  for (const value of picked) if (!known.has(value)) list.push({ value, label: labelFromValue(value, filters.names) });
  const all = list.map(({ sources, ...item }): FilterOption => {
    const some = sources && context.sources.length > 1 && context.sources.some((source) => !sources.has(source)) ? { sources: context.sources.filter((source) => sources.has(source)) } : {};
    return { ...item, ...some, count: counts.get(item.value) ?? 0, selected: picked.includes(item.value), ...(filters.names[item.value] && item.label === "Unknown" ? { label: filters.names[item.value]! } : {}) };
  });
  return [...all.filter((item) => item.count > 0), ...all.filter((item) => item.count === 0)];
}

// A picked value nothing offers any more (a deleted label, a person of another connection): its name
// when the value carries one.
function labelFromValue(value: string, names: Readonly<Record<string, string>> = {}): string {
  if (names[value]) return names[value]!;
  const named = value.lastIndexOf("name:");
  return named === -1 ? "Unknown" : value.slice(named + "name:".length);
}

// Which filters the menu offers for this list: Host only when it merges several sources.
export function offeredDimensions(sourceCount: number): Dimension[] {
  return DIMENSIONS.map((item) => item.value).filter((dimension) => dimension !== "host" || sourceCount > 1);
}

// --- Type-ahead ----------------------------------------------------------------------------------

// How well `text` matches `query` (lower is better), or null: the whole text starting with it, a word
// starting with it, then anywhere inside. Case-insensitive.
export function matchScore(text: string, query: string): number | null {
  const haystack = text.toLowerCase();
  const needle = query.trim().toLowerCase();
  if (!needle) return null;
  if (haystack.startsWith(needle)) return 0;
  if (haystack.split(/[^\p{L}\p{N}]+/u).some((word) => word.startsWith(needle)) || haystack.includes(` ${needle}`)) return 1;
  if (haystack.includes(needle)) return 2;
  return null;
}

export interface SearchHit {
  dimension: Dimension;
  option: FilterOption;
}

// Every filter's values matching what was typed, across all filters at once: word starts first, then
// values with matches in the tab, then menu order.
export function searchOptions(groups: readonly { dimension: Dimension; options: readonly FilterOption[] }[], query: string, limit = 40): SearchHit[] {
  const hits: { hit: SearchHit; score: number; order: number }[] = [];
  let order = 0;
  for (const group of groups) {
    for (const option of group.options) {
      const score = matchScore(option.label, query);
      if (score !== null) hits.push({ hit: { dimension: group.dimension, option }, score, order: order++ });
    }
  }
  return hits
    .sort((a, b) => a.score - b.score || Number(b.hit.option.count > 0) - Number(a.hit.option.count > 0) || a.order - b.order)
    .slice(0, limit)
    .map((item) => item.hit);
}

// --- Chips ---------------------------------------------------------------------------------------

// "Type: Mentions", "Label is not: bug +1": one chip per active filter, its picked values by name.
export function chipText(dimension: Dimension, labels: readonly string[], negated = false): string {
  const [first, ...rest] = labels;
  return `${DIMENSION_LABELS[dimension]}${negated ? " is not" : ""}: ${first ?? ""}${rest.length ? ` +${rest.length}` : ""}`;
}

export function chipLabels(filters: InboxFilters, dimension: Dimension, offered: readonly FilterOption[]): string[] {
  return valuesOf(filters, dimension).map((value) => offered.find((item) => item.value === value)?.label ?? labelFromValue(value, filters.names));
}

// Picks a value, remembering a person's or agent's name with it.
export function pickValue(filters: InboxFilters, dimension: Dimension, option: Pick<FilterOption, "value" | "label" | "actor">): InboxFilters {
  const next = toggleValue(filters, dimension, option.value);
  if (!option.actor) return next;
  const names = { ...next.names };
  if (valuesOf(next, dimension).includes(option.value)) names[option.value] = option.label;
  return { ...next, names };
}

// --- Quiet notes ---------------------------------------------------------------------------------

// One line per shown source a filter empties for a reason other than "nothing matches": the source has
// no such value ("Build box has no label "bug""), or runs an older plugin whose rows can't answer the
// filter ("Build box needs a plugin update to filter by label"). `legacy`: sources found on an older
// plugin.
export function quietNotes(filters: InboxFilters, rows: readonly FilterRow[], context: OptionContext, legacy: ReadonlySet<string>): string[] {
  const notes: string[] = [];
  const named: { dimension: "label" | "project" | "status"; noun: string }[] = [
    { dimension: "label", noun: "label" },
    { dimension: "project", noun: "project" },
    { dimension: "status", noun: "status" },
  ];
  for (const source of context.sources) {
    const host = context.hostLabel(source);
    const own = rows.filter((row) => sourceKey(row) === source);
    const old = legacy.has(source) || own.some((row) => row.legacy);
    const unanswered = NEEDS_NEW_ROWS.find((dimension) => valuesOf(filters, dimension).length > 0);
    if (old && unanswered) {
      notes.push(`${host} needs a plugin update to filter by ${DIMENSION_LABELS[unanswered].toLowerCase()}`);
      continue;
    }
    const catalog = context.catalogs.get(source);
    if (!catalog || legacy.has(source)) continue;
    for (const { dimension, noun } of named) {
      const picked = valuesOf(filters, dimension).filter((value) => value !== "none");
      if (!picked.length || isNegated(filters, dimension)) continue;
      const have = new Set(byName(own, { ...context, sources: [source], catalogs: new Map([[source, catalog]]) }, dimension).map((item) => item.value));
      if (picked.some((value) => have.has(value))) continue;
      const label = labelFromValue(picked[0]!);
      notes.push(`${host} has no ${noun} “${label}”${picked.length > 1 ? ` or the other ${picked.length - 1}` : ""}`);
    }
  }
  return notes;
}

// --- Bulk actions --------------------------------------------------------------------------------

export type Bulk = "read_all" | "archive_read" | "archive_completed" | "archive_all";

const CLOSED = new Set(["done", "cancelled"]);

// The rows a bulk action changes, out of the rows shown: the same rules as the whole-inbox action.
export function bulkRows<Row extends Pick<FilterRow, "unread" | "status">>(rows: readonly Row[], action: Bulk): Row[] {
  switch (action) {
    case "read_all":
      return rows.filter((row) => row.unread);
    case "archive_read":
      return rows.filter((row) => !row.unread);
    case "archive_completed":
      return rows.filter((row) => row.status !== null && CLOSED.has(row.status.category));
    case "archive_all":
      return [...rows];
  }
}

// The rows a scoped bulk action may send, and the sources it leaves out: a host on an older plugin
// (its rows lack the new fields, or it doesn't know the filter options) has no scoped bulk, and
// whole-inbox actions there would touch rows the filters hide, so it is never called.
export function bulkScope<Row extends Pick<FilterRow, "hostId" | "connection" | "legacy">>(rows: readonly Row[], legacy: ReadonlySet<string>): { rows: Row[]; skipped: string[] } {
  const skipped = new Set<string>();
  const kept = rows.filter((row) => {
    const old = row.legacy || legacy.has(sourceKey(row));
    if (old) skipped.add(sourceKey(row));
    return !old;
  });
  return { rows: kept, skipped: [...skipped] };
}

// What the menu says while filtered: "Mark 3 matching as read", "Archive 12 matching".
export function bulkLabel(action: Bulk, count: number): string {
  switch (action) {
    case "read_all":
      return `Mark ${count} matching as read`;
    case "archive_read":
      return `Archive ${count} matching read`;
    case "archive_completed":
      return `Archive ${count} matching completed`;
    case "archive_all":
      return `Archive ${count} matching`;
  }
}

export function bulkConfirmText(count: number, filtered: boolean): string {
  const noun = count === 1 ? "notification" : "notifications";
  return filtered ? `Archive ${count} matching ${noun}? The ones the filters hide stay in the inbox, and snoozed tickets stay as they are.` : `Archive all ${count} ${noun}? Snoozed tickets stay as they are.`;
}

// "12 of 40", beside the tab while filtered.
export function countText(shown: number, total: number): string {
  return `${shown} of ${total}`;
}

// "Laptop", "Laptop and Build box", "Laptop, Build box and Desk": the sources an action reaches.
export function sourceList(labels: readonly string[]): string {
  const unique = [...new Set(labels)];
  if (unique.length <= 1) return unique[0] ?? "";
  return `${unique.slice(0, -1).join(", ")} and ${unique[unique.length - 1]}`;
}

// The Updates tab's read action, on the filter line (SWE-1677): what it will mark, counted from the
// eligible unread rows shown, and where they are.
export function markReadText(count: number): string {
  return count > 0 ? `Mark ${count} read` : "All read";
}

export function markReadLabel(count: number, sources: readonly string[]): string {
  if (count === 0) return "No unread updates to mark as read";
  const where = sources.length ? ` on ${sourceList(sources)}` : "";
  return `Mark ${count} ${count === 1 ? "update" : "updates"} as read${where}`;
}

// What a scoped bulk read or archive did, per source: the ones that worked, then the ones that
// failed (their rows come back), and why rows already read stay listed under Unread.
export interface BulkResultPart {
  source: string;
  count: number;
  ok: boolean;
  // Why it failed, as the host said.
  error?: string;
}

export function bulkResultText(action: "read" | "archive", parts: readonly BulkResultPart[], keptRead = false): string {
  const done = parts.filter((part) => part.ok);
  const failed = parts.filter((part) => !part.ok);
  const verb = action === "read" ? "Marked" : "Archived";
  const sentences: string[] = [];
  if (done.length) {
    const count = done.reduce((sum, part) => sum + part.count, 0);
    sentences.push(`${verb} ${count}${action === "read" ? " read" : ""} on ${sourceList(done.map((part) => part.source))}.`);
  }
  for (const part of failed) {
    const why = part.error ? ` (${shortError(part.error)})` : "";
    sentences.push(`Couldn't update ${part.count} on ${part.source}${why}; ${part.count === 1 ? "it stays" : "they stay"} ${action === "read" ? "unread" : "in the inbox"}.`);
  }
  if (keptRead && action === "read" && done.length) sentences.push("Read rows stay listed until you leave this view.");
  return sentences.join(" ");
}

// A host's error as the result line says it: one line, without the transport's prefix and request
// fields, at most 80 characters.
export function shortError(error: string): string {
  const text = error
    .replace(/\s+/g, " ")
    .replace(/^(Request failed|Error): /i, "")
    .replace(/ (requestType|code)=\S+/g, "")
    .replace(/: multica\.\S+$/, "")
    .trim()
    .replace(/\.$/, "");
  return text.length > 80 ? `${text.slice(0, 79).trimEnd()}…` : text;
}
