// Paseo's title bar for a ticket screen. A screen's title comes only from the params it was opened
// with, but a ticket screen changes its ticket in place (archive or snooze in the inbox, ‹ › and
// sub-issues elsewhere), so on a phone it names the list it was opened from ("Inbox", "Issues") and
// the page's own context row names the ticket shown. Older links (no `list`) keep "KEY · title".

import { boardSectionFromParams, type Section } from "./nav-sections.ts";

export const INBOX_TICKET_SCOPE = "inbox-ticket";
// The param a phone's ticket openers set to the list's name.
export const LIST_PARAM = "list";
export const ISSUES_LIST = "Issues";

// `inboxInSidebar`: the Multica sidebar holds the Inbox, so a screen asked for the Inbox shows
// Multica's home or Issues instead (nav-sections.ts workspaceSection) and is titled "Multica".
export function issueScreenTitle(params: Record<string, string | undefined>, opts: { moved: boolean; inboxList: boolean; inboxInSidebar?: boolean }): string {
  if (opts.inboxList && (!params.issueId || opts.moved)) return opts.inboxInSidebar && !opts.moved ? "Multica" : "Inbox";
  if (params.issueId && opts.moved) return "Multica";
  if (params.issueId && params.scope === INBOX_TICKET_SCOPE && !opts.inboxInSidebar) return "Inbox";
  if (params.issueId && params[LIST_PARAM]) return params[LIST_PARAM] === "My issues" ? ISSUES_LIST : params[LIST_PARAM]!;
  if (params.identifier) return params.title ? `${params.identifier} · ${params.title}` : params.identifier;
  return "Ticket";
}

// The key Paseo's title bar shows for this screen, if any: the page leaves it out of its own row.
export function titleKey(params: Record<string, string | undefined>): string | undefined {
  return params.scope === INBOX_TICKET_SCOPE || params[LIST_PARAM] ? undefined : params.identifier;
}

// The board screen's title (issue #154): a phone shows it in Paseo's header bar, so each section names
// itself, and a screen the host picker moved keeps "Multica". `shown`: the section a wide layout
// switched to in place (wide-sections.ts), instead of the one it was opened with.

const SECTION_TITLES: Record<string, string> = {
  search: "Search",
  inbox: "Inbox",
  chat: "Chat",
  working: "Working",
  prs: "Pull requests",
  agents: "Agents",
};

export function sectionTitle(section: string | undefined): string {
  if (section === "board") return ISSUES_LIST;
  return (section && SECTION_TITLES[section]) ?? "Multica";
}

export function boardScreenTitle(params: Record<string, string | undefined>, opts: { moved: boolean; inboxInSidebar?: boolean; shown?: Section }): string {
  if (opts.moved) return "Multica";
  const section = opts.shown ?? boardSectionFromParams(params);
  if (opts.inboxInSidebar && section === "inbox") return "Multica";
  return sectionTitle(section);
}
