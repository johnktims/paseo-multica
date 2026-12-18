// The sections of the Multica screen. Pure, so routing.ts can use them in tests.
export const SECTIONS = ["navigation", "board", "search", "inbox", "chat", "working", "prs", "agents"] as const;
export type Section = (typeof SECTIONS)[number];

export function parseSection(value: string | undefined): Section | null {
  if (value === "my-issues" || value === "mine") return "board";
  return SECTIONS.find((section) => section === value) ?? null;
}

// Older links used boardView or entry to open the former My issues screen.
export function boardSectionFromParams(params: Record<string, string | undefined>): Section {
  const section = parseSection(params.section);
  if (section) return section;
  if (params.view === "inbox") return "inbox";
  if (params.boardView === "all" || params.boardView === "mine" || params.entry === "mine" || params.ticket) return "board";
  return "inbox";
}

// With the Multica sidebar selected, the sidebar holds the Inbox (and, on a phone, Search), so the
// workspace never repeats it: it shows Issues on wide layouts and Multica's home on a phone.
export function workspaceSection(section: Section, inboxInSidebar: boolean, compact: boolean): Section {
  if (!inboxInSidebar) return section;
  if (section === "inbox" || (compact && section === "search")) return compact ? "navigation" : "board";
  return section;
}
