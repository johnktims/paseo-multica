// Saved inbox filters ("presets", issue #138), without React or I/O, used by the hosts that keep them
// (server/inbox-presets.ts) and the client that merges and edits them (client/inbox-preset-data.ts).
//
// Every host keeps its own list. A change is written to every shown host, and lists are merged by id,
// the newer `updatedAt` winning, so a preset edited on one device reaches the others through whichever
// host they share. Deleting leaves a marker (`deleted`) for the same reason. Order is `position`.
import type { InboxFilters, InboxPreset } from "./contracts.ts";

export const EMPTY_FILTERS: InboxFilters = { unread: false, types: [], from: [], received: null, statuses: [], priorities: [], agent: null, projects: [], assignees: [], labels: [], dueDates: [], hosts: [], negated: [], names: {} };

// Older than any change a user makes, so an edit or delete of a starter always wins a merge.
const STARTED = "2026-01-01T00:00:00.000Z";

// What a host has before anyone saved a preset there. Same ids on every host, so they merge as one.
export const STARTER_PRESETS: readonly InboxPreset[] = [
  { id: "starter-mentions-assigned", name: "Mentions & assigned", filters: { ...EMPTY_FILTERS, types: ["mention", "assign"] }, position: 1, revision: 0, updatedAt: STARTED },
  // Agent runs that finished, failed or wait on you, with no agent working on the ticket now.
  { id: "starter-agents-need-me", name: "Agents need me", filters: { ...EMPTY_FILTERS, types: ["run"], agent: "idle" }, position: 2, revision: 0, updatedAt: STARTED },
  { id: "starter-unread", name: "Unread", filters: { ...EMPTY_FILTERS, unread: true }, position: 3, revision: 0, updatedAt: STARTED },
];

// Which of two copies of one preset is newer: the higher revision, then the later time (a tie keeps
// `a`). Revisions first, because the devices' clocks differ.
export function isNewer(b: InboxPreset, a: InboxPreset): boolean {
  return (b.revision ?? 0) !== (a.revision ?? 0) ? (b.revision ?? 0) > (a.revision ?? 0) : b.updatedAt > a.updatedAt;
}

function newer(a: InboxPreset, b: InboxPreset): InboxPreset {
  return isNewer(b, a) ? b : a;
}

// Deleted markers are kept this long, then dropped (a host off for longer may bring one back).
export const TOMBSTONE_MS = 30 * 86_400_000;

// Several hosts' lists as one, by id, the newest copy of each. Deleted markers stay in.
export function mergePresets(lists: readonly (readonly InboxPreset[])[]): InboxPreset[] {
  const byId = new Map<string, InboxPreset>();
  for (const list of lists) for (const preset of list) byId.set(preset.id, byId.has(preset.id) ? newer(byId.get(preset.id)!, preset) : preset);
  return [...byId.values()];
}

// What a host keeps after a put: its list with each incoming preset that is newer than its copy.
export function putPresets(stored: readonly InboxPreset[], incoming: readonly InboxPreset[], now = Date.now()): InboxPreset[] {
  return mergePresets([stored, incoming]).filter((preset) => !preset.deleted || now - Date.parse(preset.updatedAt) < TOMBSTONE_MS);
}

// The presets the menu lists, in order.
export function shownPresets(presets: readonly InboxPreset[]): InboxPreset[] {
  return presets.filter((preset) => !preset.deleted).sort((a, b) => a.position - b.position || a.name.localeCompare(b.name));
}

// What a host lacks of the merged list (absent there, or older there), to write back so the hosts
// agree again after one was off while a preset changed.
export function behind(host: readonly InboxPreset[], merged: readonly InboxPreset[]): InboxPreset[] {
  const mine = new Map(host.map((preset) => [preset.id, preset]));
  return merged.filter((preset) => {
    const own = mine.get(preset.id);
    return !own || isNewer(preset, own);
  });
}

function sorted(list: readonly string[]): string {
  return [...list].sort().join("\n");
}

// Names (the display names of picked people) don't make two filters different.
const LISTS = ["types", "from", "statuses", "priorities", "projects", "assignees", "labels", "dueDates", "hosts", "negated"] as const;

export function sameFilters(a: InboxFilters, b: InboxFilters): boolean {
  return a.unread === b.unread && a.agent === b.agent && a.received === b.received && LISTS.every((field) => sorted(a[field]) === sorted(b[field]));
}

// The switcher's state: no filter ("All"), a filter not saved as a preset, or a preset (perhaps
// changed since it was picked: "Mentions • edited").
export type PresetState = { kind: "all" } | { kind: "unsaved" } | { kind: "preset"; preset: InboxPreset; edited: boolean };

export function presetState(presetId: string | null, filters: InboxFilters, presets: readonly InboxPreset[]): PresetState {
  const preset = presetId ? presets.find((item) => item.id === presetId && !item.deleted) : undefined;
  if (preset) return { kind: "preset", preset, edited: !sameFilters(preset.filters, filters) };
  return sameFilters(filters, EMPTY_FILTERS) ? { kind: "all" } : { kind: "unsaved" };
}

// --- Edits: each returns the presets that changed, to write ---------------------------------------

const next = (preset: InboxPreset) => (preset.revision ?? 0) + 1;

export function newPresetId(random: () => number = Math.random): string {
  let tail = "";
  for (let i = 0; i < 10; i++) tail += "abcdefghijklmnopqrstuvwxyz0123456789"[Math.floor(random() * 36)];
  return `preset-${tail}`;
}

export function cleanName(name: string): string {
  return name.replace(/\s+/g, " ").trim().slice(0, 60);
}

// A new preset at the end of the list.
export function savePreset(presets: readonly InboxPreset[], name: string, filters: InboxFilters, now: string, id = newPresetId()): InboxPreset {
  const last = shownPresets(presets).at(-1)?.position ?? 0;
  return { id, name: cleanName(name) || "Untitled", filters: structuredClone(filters), position: last + 1, revision: 1, updatedAt: now };
}

export function updatePreset(preset: InboxPreset, filters: InboxFilters, now: string): InboxPreset {
  return { ...preset, filters: structuredClone(filters), revision: next(preset), updatedAt: now };
}

export function renamePreset(preset: InboxPreset, name: string, now: string): InboxPreset {
  return { ...preset, name: cleanName(name) || preset.name, revision: next(preset), updatedAt: now };
}

export function deletePreset(preset: InboxPreset, now: string): InboxPreset {
  return { ...preset, deleted: true, revision: next(preset), updatedAt: now };
}

// Undo of a delete: the preset as it was, newer than the delete so the merge keeps it.
export function restorePreset(preset: InboxPreset, now: string): InboxPreset {
  const { deleted: _deleted, ...rest } = preset;
  return { ...rest, revision: next(preset) + 1, updatedAt: now };
}

// Moves a preset one place up (-1) or down (1): it swaps positions with its neighbour. Returns the two
// changed presets, or none at an end.
export function movePreset(presets: readonly InboxPreset[], id: string, by: -1 | 1, now: string): InboxPreset[] {
  const list = shownPresets(presets);
  const at = list.findIndex((preset) => preset.id === id);
  const other = list[at + by];
  if (at === -1 || !other) return [];
  const self = list[at]!;
  // Equal positions (two hosts' presets made at once) still swap.
  const [a, b] = self.position === other.position ? [other.position + by, self.position] : [other.position, self.position];
  return [
    { ...self, position: a, revision: next(self), updatedAt: now },
    { ...other, position: b, revision: next(other), updatedAt: now },
  ];
}

// The preset after (1) or before (-1) the current one, for the cycle keys; "All" (null) sits before
// the first.
export function cyclePreset(presets: readonly InboxPreset[], currentId: string | null, by: -1 | 1): InboxPreset | null {
  const list = shownPresets(presets);
  const ring: (InboxPreset | null)[] = [null, ...list];
  const at = Math.max(0, ring.findIndex((preset) => (preset?.id ?? null) === currentId));
  return ring[(at + by + ring.length) % ring.length] ?? null;
}
