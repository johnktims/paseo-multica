// The sections of the Multica screen. Pure, so routing.ts can use them in tests.
export const SECTIONS = ["board", "search", "inbox", "chat", "working", "prs", "agents"] as const;
export type Section = (typeof SECTIONS)[number];

export function parseSection(value: string | undefined): Section | null {
  return SECTIONS.find((section) => section === value) ?? null;
}
