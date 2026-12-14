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
