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
  const ticket = settings.lastTicket;
  const ownTicket = ticket && (ticket.source === source || ticket.source === LEGACY_SOURCE) ? { issueId: ticket.issueId, scope: ticket.scope } : null;
  return { ...sourcePrefs(settings, source), categories: settings.categories, boardView: settings.boardView, lastTicket: ownTicket };
}

// Applies a change made on one source. Source values go under that source; the last ticket
// remembers its source. The first edit on a source copies the legacy values it was reading.
export function applyChange(settings: ViewSettings, source: string, change: Partial<ViewPrefs>): ViewSettings {
  const { categories, boardView, lastTicket, ...own } = change;
  const next: ViewSettings = { ...settings };
  if (categories !== undefined) next.categories = categories;
  if (boardView !== undefined) next.boardView = boardView;
  if (lastTicket !== undefined) next.lastTicket = lastTicket ? { source, ...lastTicket } : null;
  if (Object.keys(own).length > 0) next.sources = { ...settings.sources, [source]: { ...sourcePrefs(settings, source), ...own } };
  return next;
}

// Where the sidebar row reopens: the last ticket and its source. The legacy source means the
// host the screen runs on.
export function lastTicketSource(settings: ViewSettings, screenSource: string): string | null {
  const ticket = settings.lastTicket;
  if (!ticket) return null;
  return ticket.source === LEGACY_SOURCE ? screenSource : ticket.source;
}
