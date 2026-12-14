// Pure helpers for the device's view settings: one source's view of them, and edits to them.
import { LEGACY_SOURCE, VIEW_DEFAULTS, type SourcePrefs, type ViewPrefs, type ViewSettings } from "../shared/contracts.ts";

const SOURCE_DEFAULTS: SourcePrefs = {
  selection: VIEW_DEFAULTS.selection,
  assignees: VIEW_DEFAULTS.assignees,
  quickCreateAgentId: VIEW_DEFAULTS.quickCreateAgentId,
};

// A source without its own values yet takes what an older version saved for "the" host.
export function sourcePrefs(settings: ViewSettings, source: string): SourcePrefs {
  return settings.sources[source] ?? settings.sources[LEGACY_SOURCE] ?? SOURCE_DEFAULTS;
}

export function prefsFor(settings: ViewSettings, source: string): ViewPrefs {
  return { ...sourcePrefs(settings, source), categories: settings.categories, boardView: settings.boardView };
}

// The first edit on a source copies the legacy values it was reading.
export function applyChange(settings: ViewSettings, source: string, change: Partial<ViewPrefs>): ViewSettings {
  const { categories, boardView, ...own } = change;
  const next: ViewSettings = { ...settings };
  if (categories !== undefined) next.categories = categories;
  if (boardView !== undefined) next.boardView = boardView;
  if (Object.keys(own).length > 0) next.sources = { ...settings.sources, [source]: { ...sourcePrefs(settings, source), ...own } };
  return next;
}
