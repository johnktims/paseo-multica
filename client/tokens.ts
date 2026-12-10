// The plugin's type scale and metrics, measured from Multica's own web app (issue #102) with
// getComputedStyle and getBoundingClientRect at 1440 × 900 and 390 × 844, so the plugin is as compact
// as Multica. Every font size in client/*.tsx comes from here (client/tokens.test.ts checks it);
// spacing, radii and heights on the main screens do too. Colours come from client/palette.ts.
//
// Multica draws the same sizes on a phone as on a desktop (only an editable description grows to
// 16/26). Where a phone needs more, it is the tap area, not the drawing: keep the visual size from
// here and let TapTarget (client/tap-target.tsx) grow the touch box to 44 × 44.
import { Platform, type TextStyle } from "react-native";

// Multica sets Inter. A plugin can't ship or load a font (the SDK has no font API and the client
// may not touch the DOM), and Paseo's web UI loads none, so this names Inter first and falls back
// to Paseo's own system stack: Inter shows where the computer has it installed, the system face
// (SF Pro on Apple, Segoe UI on Windows, Roboto/Noto on Linux) everywhere else. A native app can
// only name fonts it bundles, so there it stays Paseo's default.
export const fontFamily: string | undefined =
  Platform.OS === "web" ? 'Inter, system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Helvetica, Arial, sans-serif' : undefined;

export const weight = {
  regular: "400",
  medium: "500",
  semibold: "600",
} as const satisfies Record<string, TextStyle["fontWeight"]>;

function role(fontSize: number, lineHeight: number): { fontSize: number; lineHeight: number; fontFamily?: string } {
  return fontFamily ? { fontSize, lineHeight, fontFamily } : { fontSize, lineHeight };
}

// Size / line height pairs, named for what Multica uses them for. Spread one into a Text style:
// `style={{ ...font.body, color }}`.
export const font = {
  // Counts in badges, chips on cards, short timestamps: 11/15.
  micro: role(11, 15),
  // Ticket keys, meta lines, section headers, column headers, small buttons: 12/16.
  caption: role(12, 16),
  // Buttons, property rows, activity lines, timestamps beside a name: 13/18.
  label: role(13, 18),
  // Navigation rows, list rows, menus, inputs, chat and inbox titles: 14/20.
  body: role(14, 20),
  // Card titles: 14 at a tighter 1.375.
  cardTitle: role(14, 19.25),
  // Running text: descriptions, comments, chat messages, 14 at 1.625.
  prose: role(14, 22.75),
  // An editable description on a phone: 16/26 (Multica grows it so a phone doesn't zoom).
  proseCompact: role(16, 26),
  // A text field on a phone: 16 px, so iOS doesn't zoom into it.
  inputCompact: role(16, 20),
  // Section headings ("Activity"), sidebar titles: 16/24.
  heading: role(16, 24),
  // Inbox detail heading, dialog titles: 18/28.
  title: role(18, 28),
  // The ticket title: 24/32.
  display: role(24, 32),
} as const;

// Monospace text (paths, commands, diffs, logs). Multica uses Geist Mono, which Paseo doesn't have.
export const mono = {
  small: { fontSize: 11, lineHeight: 16 },
  base: { fontSize: 12, lineHeight: 18 },
} as const;

// Multica's spacing steps (a 4 px grid with half steps).
export const space = {
  0.5: 2,
  1: 4,
  1.5: 6,
  2: 8,
  2.5: 10,
  3: 12,
  4: 16,
  5: 20,
  6: 24,
  8: 32,
} as const;

export const radii = {
  // Inline badges inside a line of text.
  xs: 3,
  sm: 4,
  // Buttons, rows, inputs, menus.
  md: 6,
  // Cards, popovers, the chat composer.
  lg: 8,
  // Comment cards, dialogs, board columns.
  xl: 12,
  // Chat bubbles.
  bubble: 16,
  full: 999,
} as const;

// Heights of controls and rows.
export const heights = {
  // Icon-only buttons inside a row (a row's "…").
  iconButton: 20,
  // Property chips in New issue, small pills.
  chip: 24,
  // Buttons, section headers, the board column header.
  button: 28,
  // Navigation rows, property rows, inputs.
  row: 32,
  // A list row (Search, Working, pull requests).
  listRow: 36,
  // A group header in a list.
  groupHeader: 40,
  // A chat in the chat list (32 px avatar, two lines).
  chatRow: 56,
  // A tap area on a phone.
  tap: 44,
} as const;

// Multica's buttons: 28 high, 10 px in, 6 px corners, 13/18 medium. On a phone the box is 44 high so
// it stays a 44 pt target.
export function buttonBox(compact: boolean) {
  return { minHeight: compact ? heights.tap : heights.button, paddingHorizontal: space[2.5], borderRadius: radii.md, alignItems: "center", justifyContent: "center" } as const;
}
export const buttonLabel = { ...font.label, fontWeight: weight.medium } as const;

export const iconSize = {
  xs: 12,
  sm: 14,
  md: 16,
  lg: 18,
  xl: 20,
} as const;

export const avatarSize = {
  // An actor inline in an activity line.
  xs: 14,
  // A card's assignee, a reply composer.
  sm: 20,
  // A comment's author.
  md: 24,
  // A chat or an inbox row.
  lg: 32,
} as const;

// Fixed widths on wide layouts.
export const panels = {
  // Multica's navigation column (its rail plus sidebar are 56 + 280).
  sidebar: 280,
  // A board column, with its 8 px padding; the cards inside are 264 wide.
  column: 280,
  // The ticket's properties panel.
  properties: 320,
  // The ticket page's text column (692 of text inside 32 px padding).
  content: 756,
  // The chat thread's column.
  chat: 896,
  // New issue.
  dialog: 672,
  // The label column of a property row (Multica's is 61 + 8; this fits "Blocked by").
  propertyLabel: 72,
} as const;

// The board card: 12 px above and below, 10 px at the sides; 4 px under the key, 6 px above the
// chips, 8 px above the assignee line; 8 px between cards.
export const cardMetrics = {
  paddingVertical: 12,
  paddingHorizontal: 10,
  keyGap: 4,
  chipGap: 6,
  footerGap: 8,
  radius: radii.lg,
  spacing: 8,
} as const;
