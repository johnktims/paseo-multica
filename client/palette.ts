// The plugin's colours, by role (issue #103). Every colour in client/*.tsx comes from a Palette
// (client/palette.test.ts checks that no other client file names a theme token or a colour literal).
//
// A role says what a colour is for ("the background of a selected row"), not which token it is.
// Each role has two sources:
// - Paseo's theme (paseoPalette): what the plugin drew before roles existed, so it follows
//   whichever Paseo theme the user picked.
// - Multica's own colours (multicaPalette), light and dark, measured from Multica's running web app
//   (issue #103: getComputedStyle, converted to sRGB hex). Light or dark follows the Paseo theme.
// Settings -> Plugins -> Multica -> Appearance -> "Multica theme" (per device, on by default) picks
// between them (client/appearance.ts).
//
// Components read the palette with paletteOf(theme). The screen roots (index.client.tsx) call
// usePalette(theme) and hand their tree a theme that carries the palette, so a change reaches every
// component at once, memoised ones included.
import type { PluginTheme, PluginThemeContribution } from "@getpaseo/plugin";
import { useMemo, useRef } from "react";
import type { ViewStyle } from "react-native";

type ThemeColors = PluginTheme["colors"];

// The theme tokens a host can be tinted with (client/host-color.ts stores these names).
export type HostTint = "accent" | "statusWarning" | "statusDanger" | "statusSuccess" | "foregroundMuted";

export type PriorityRole = "urgent" | "high" | "medium" | "low";

export type StatusRole = "backlog" | "todo" | "in_progress" | "in_review" | "done" | "blocked" | "cancelled";

export interface Palette {
  // Whether the colours are a dark scheme (from the theme's background, see isDarkTheme).
  dark: boolean;

  // Backgrounds.
  // The screen behind everything: lists, the board, the ticket page, header bars.
  page: string;
  // The navigation column on wide layouts.
  sidebar: string;
  // Cards, comment cards, boxes and secondary buttons that sit on the page.
  surface: string;
  // Dialogs and sheets (Modal.Content).
  dialog: string;
  // Menus and popovers that float over the page.
  popover: string;
  // Text fields.
  input: string;
  // Code, logs and command output.
  code: string;
  // A row or button under the pointer, and one being pressed.
  hover: string;
  pressed: string;
  // The selected row, tab or option; the active navigation entry.
  selected: string;
  navActive: string;
  // A neutral filled control: a pill, a disabled button, a switch's track when off.
  control: string;
  // A small chip on a card (project, labels), and its outline.
  chip: string;
  chipBorder: string;
  // A board column behind its cards (Paseo: none).
  column: string;

  // Borders.
  // Cards, boxes, chips and buttons.
  border: string;
  // Lines between rows and between a header and its content.
  divider: string;
  // Text fields.
  inputBorder: string;
  // The border of a selected chip, tab or option.
  selectedBorder: string;
  // The ring around the focused card (J and K on the board).
  focusRing: string;
  // Placeholder blocks while a list loads.
  skeleton: string;

  // Text.
  text: string;
  textMuted: string;
  // Times and other secondary meta, one step lighter than textMuted.
  textFaint: string;
  // Text links and text buttons ("Reply", "Undo", "Open").
  link: string;

  // The accent: a selected check or radio, the newest-first marker, a ticket the agent is working on.
  brand: string;
  // Text and icons on a brand fill.
  onBrand: string;
  // The tick beside a chosen item in a menu or list.
  checkMark: string;
  // An agent's name where it is told apart from people's.
  agent: string;
  // The primary button (Send, Create, Set) and its label.
  primary: string;
  primaryText: string;
  // A primary button that can't be pressed yet.
  primaryDisabled: string;
  primaryDisabledText: string;

  // Meaning.
  success: string;
  warning: string;
  // Words in the warning colour (an icon can be lighter than text may be).
  warningText: string;
  danger: string;
  info: string;
  // Text and icons on a danger fill (the swipe-to-archive action).
  onDanger: string;
  // An agent working on a ticket, one waiting on you, one queued.
  working: string;
  waiting: string;
  queued: string;
  // The unread dot, and a count badge with its text.
  unread: string;
  badge: string;
  badgeText: string;
  // A pinned star.
  star: string;

  // Tickets.
  status: Record<StatusRole, string>;
  // The mark inside a done status circle.
  statusDoneMark: string;
  // Priority marks: the urgent square and the bars' colour per level.
  priority: Record<PriorityRole, string>;
  // A bar that isn't filled: a colour of its own, or (null) the level's colour at emptyBarOpacity.
  priorityBarEmpty: string | null;
  emptyBarOpacity: number;

  // Pull requests and diffs.
  merged: string;
  diffAdd: string;
  diffRemove: string;

  // Avatars.
  avatar: string;
  avatarBorder: string;
  avatarText: string;

  // Host tints (client/host-color.ts), by the token name a host's setting stores.
  host: Record<HostTint, string>;

  // A card's shadow, where the look has one (null: the border alone), and a menu's.
  // The light running round a working agent's chip (issue #104), in order round the ring.
  beam: readonly string[];
  cardShadow: ViewStyle | null;
  popoverShadow: ViewStyle;
}

// A merged pull request is purple everywhere people review code; the theme's accent can be green,
// which reads as "open". This purple keeps enough contrast on light and dark surfaces.
// (Formerly client/fixed-colors.ts: the one colour no theme token says.)
const MERGED_PURPLE = "#8250df";
// Multica's beam, a conic gradient from warm to blue: its mark for "an agent is on it", the same in
// light and dark, so no theme token stands for it.
const BEAM = ["#ffbe7b", "#ff777f", "#ff8ab4", "#a07cfe", "#5b9dff"] as const;

// Relative luminance (WCAG) of a CSS colour: hex (#rgb, #rrggbb, #rrggbbaa) or rgb()/rgba().
// Null when it can't be read.
export function luminance(color: string): number | null {
  const rgb = parseColor(color);
  if (!rgb) return null;
  const [r, g, b] = rgb.map((v) => {
    const c = v / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

export function parseColor(color: string): [number, number, number] | null {
  const value = color.trim().toLowerCase();
  const hex = /^#([0-9a-f]{3,8})$/.exec(value);
  if (hex) {
    const h = hex[1];
    if (h.length === 3 || h.length === 4) return [0, 1, 2].map((i) => parseInt(h[i] + h[i], 16)) as [number, number, number];
    if (h.length === 6 || h.length === 8) return [0, 2, 4].map((i) => parseInt(h.slice(i, i + 2), 16)) as [number, number, number];
    return null;
  }
  const rgb = /^rgba?\(\s*([\d.]+)[\s,]+([\d.]+)[\s,]+([\d.]+)/.exec(value);
  if (rgb) return [Number(rgb[1]), Number(rgb[2]), Number(rgb[3])];
  return null;
}

// Paseo's plugin theme doesn't say whether it is light or dark (PluginTheme has colours only), so
// the page background decides: dark when its luminance is under the midpoint.
export function isDarkTheme(colors: Pick<ThemeColors, "surface0">): boolean {
  const l = luminance(colors.surface0);
  return l !== null && l < 0.18;
}

// Paseo's theme, role by role: exactly what the plugin drew from theme.colors before roles existed.
export function paseoPalette(colors: ThemeColors): Palette {
  return {
    dark: isDarkTheme(colors),
    page: colors.surface0,
    sidebar: colors.surface1,
    surface: colors.surface1,
    dialog: colors.surface0,
    popover: colors.surface1,
    input: colors.surface0,
    code: colors.surface0,
    hover: colors.surface2,
    pressed: colors.surface2,
    selected: colors.surface2,
    navActive: colors.surface2,
    control: colors.surface2,
    chip: colors.surface0,
    chipBorder: colors.border,
    column: "transparent",
    border: colors.border,
    divider: colors.border,
    inputBorder: colors.border,
    selectedBorder: colors.accent,
    focusRing: colors.accent,
    skeleton: colors.border,
    text: colors.foreground,
    textMuted: colors.foregroundMuted,
    textFaint: colors.foregroundMuted,
    link: colors.accent,
    brand: colors.accent,
    onBrand: colors.accentForeground,
    checkMark: colors.accent,
    agent: colors.accent,
    primary: colors.accent,
    primaryText: colors.accentForeground,
    primaryDisabled: colors.surface2,
    primaryDisabledText: colors.foregroundMuted,
    success: colors.statusSuccess,
    warning: colors.statusWarning,
    warningText: colors.statusWarning,
    danger: colors.statusDanger,
    info: colors.accent,
    onDanger: colors.accentForeground,
    working: colors.accent,
    waiting: colors.statusWarning,
    queued: colors.border,
    unread: colors.accent,
    badge: colors.accent,
    badgeText: colors.accentForeground,
    star: colors.statusWarning,
    status: {
      backlog: colors.foregroundMuted,
      todo: colors.foregroundMuted,
      in_progress: colors.statusWarning,
      in_review: colors.statusSuccess,
      done: colors.accent,
      blocked: colors.statusDanger,
      cancelled: colors.statusDanger,
    },
    statusDoneMark: colors.accentForeground,
    priority: { urgent: colors.statusDanger, high: colors.foregroundMuted, medium: colors.foregroundMuted, low: colors.foregroundMuted },
    priorityBarEmpty: colors.border,
    emptyBarOpacity: 1,
    merged: MERGED_PURPLE,
    diffAdd: colors.statusSuccess,
    diffRemove: colors.statusDanger,
    avatar: colors.surface2,
    avatarBorder: colors.border,
    avatarText: colors.foregroundMuted,
    host: {
      accent: colors.accent,
      statusWarning: colors.statusWarning,
      statusDanger: colors.statusDanger,
      statusSuccess: colors.statusSuccess,
      foregroundMuted: colors.foregroundMuted,
    },
    beam: BEAM,
    cardShadow: null,
    popoverShadow: { elevation: 6, shadowColor: colors.foreground, shadowOpacity: 0.12, shadowRadius: 8, shadowOffset: { width: 0, height: 2 } },
  };
}

// Multica's colours, measured from its web app (issue #103; the table in the issue, and the roles it
// lacks measured the same way). Our own palette: the names are the plugin's roles, not Multica's.
// Light first, dark second.
function pick(dark: boolean) {
  return (light: string, darkValue: string) => (dark ? darkValue : light);
}

export function multicaPalette(dark: boolean): Palette {
  const v = pick(dark);
  const text = v("#09090b", "#fafafa");
  const textMuted = v("#64646e", "#9f9fa9");
  const textFaint = v("#81818b", "#7f7f89");
  const page = v("#fbfbfb", "#111114");
  const surface = v("#ffffff", "#18181b");
  const muted = v("#f4f4f5", "#27272a");
  const selected = v("#eeeef0", "#2d2d31");
  const border = v("#e4e4e7", "rgba(255, 255, 255, 0.10)");
  const brand = v("#0070e3", "#4390ee");
  const info = v("#0073d5", "#0f92f7");
  const success = v("#1c882d", "#4aa651");
  const warning = v("#dca400", "#cb9400");
  const danger = v("#e7000b", "#ff6467");
  const focusRing = v("#9f9fa9", "#71717b");
  return {
    dark,
    page,
    // Multica's navigation column is the page canvas, with a divider on its right.
    sidebar: page,
    surface,
    dialog: surface,
    popover: v("#ffffff", "#1e1e21"),
    input: surface,
    // Inline code: 3 % black on light (Multica); dark is the same idea in white.
    code: v("rgba(0, 0, 0, 0.03)", "rgba(255, 255, 255, 0.04)"),
    hover: muted,
    pressed: selected,
    selected,
    navActive: v("#e9e9eb", "#27272a"),
    control: muted,
    chip: v("rgba(243, 243, 245, 0.60)", "rgba(39, 39, 42, 0.60)"),
    // Multica's pills have no outline.
    chipBorder: "transparent",
    column: v("rgba(245, 245, 245, 0.40)", "rgba(39, 39, 42, 0.40)"),
    border,
    divider: v("#ececef", "rgba(255, 255, 255, 0.06)"),
    inputBorder: v("#e4e4e7", "rgba(255, 255, 255, 0.15)"),
    // Multica marks a chosen chip or option with its focus grey rather than a colour.
    selectedBorder: focusRing,
    focusRing,
    skeleton: muted,
    text,
    textMuted,
    textFaint,
    link: brand,
    brand,
    onBrand: "#fafafa",
    // Multica's menus tick a chosen item in the text colour, and name agents like people.
    checkMark: text,
    agent: text,
    primary: v("#18181b", "#e4e4e7"),
    primaryText: v("#fafafa", "#18181b"),
    primaryDisabled: muted,
    primaryDisabledText: textFaint,
    success,
    warning,
    // Multica's amber (#dca400) is 2.2:1 on its light page, too faint for words; this darker amber
    // of the same hue is 4.5:1. Dark mode's amber already reads.
    warningText: v("#8f6b00", "#cb9400"),
    danger,
    info,
    // White on Multica's dark-mode red is too faint; near-black reads.
    onDanger: v("#ffffff", "#18181b"),
    working: brand,
    waiting: warning,
    queued: focusRing,
    unread: brand,
    badge: brand,
    badgeText: "#fafafa",
    star: warning,
    status: { backlog: textMuted, todo: textMuted, in_progress: warning, in_review: success, done: info, blocked: danger, cancelled: textMuted },
    // The check is cut out of the done circle, so it shows the page behind it.
    statusDoneMark: page,
    priority: { urgent: danger, high: v("#ec6f00", "#f67f2f"), medium: warning, low: info },
    priorityBarEmpty: null,
    emptyBarOpacity: 0.35,
    merged: MERGED_PURPLE,
    diffAdd: success,
    diffRemove: danger,
    avatar: muted,
    avatarBorder: v("#e4e4e7", "rgba(255, 255, 255, 0.06)"),
    avatarText: textMuted,
    host: { accent: brand, statusWarning: warning, statusDanger: danger, statusSuccess: success, foregroundMuted: textMuted },
    beam: BEAM,
    // Multica's card shadow is 0 1px 2px at 4 % slate on light, 20 % black on dark; one RN shadow.
    cardShadow: dark
      ? { shadowColor: "#000000", shadowOpacity: 0.2, shadowRadius: 2, shadowOffset: { width: 0, height: 1 }, elevation: 1 }
      : { shadowColor: "#0f172a", shadowOpacity: 0.05, shadowRadius: 2, shadowOffset: { width: 0, height: 1 }, elevation: 1 },
    popoverShadow: dark
      ? { shadowColor: "#000000", shadowOpacity: 0.4, shadowRadius: 24, shadowOffset: { width: 0, height: 8 }, elevation: 6 }
      : { shadowColor: "#0f172a", shadowOpacity: 0.08, shadowRadius: 24, shadowOffset: { width: 0, height: 8 }, elevation: 6 },
  };
}

// Which colours the screens use: Multica's (the default) or the Paseo theme's.
export type PaletteSource = "multica" | "paseo";

// The palette for a theme and source. Built once per theme object and source.
const built = new WeakMap<object, Partial<Record<PaletteSource, Palette>>>();
export function buildPalette(colors: ThemeColors, source: PaletteSource = "paseo"): Palette {
  let entry = built.get(colors);
  if (!entry) {
    entry = {};
    built.set(colors, entry);
  }
  return (entry[source] ??= source === "multica" ? multicaPalette(isDarkTheme(colors)) : paseoPalette(colors));
}

// A theme that carries its palette: what the screen roots hand down. A component given a plain theme
// (one that didn't come through a root) gets the palette built from its colours.
const attached = new WeakMap<object, Palette>();

export function withPalette(theme: PluginTheme, palette: Palette): PluginTheme {
  const carrier: PluginTheme = { colors: theme.colors };
  attached.set(carrier, palette);
  return carrier;
}

// A component's palette: the one its root attached, else built from the theme with the source the
// device last chose (lastSource), for a component that didn't come through a root.
let lastSource: PaletteSource = "multica";
export function paletteOf(theme: PluginTheme): Palette {
  return attached.get(theme) ?? buildPalette(theme.colors, lastSource);
}

// The palette for a screen root's theme and the device's choice, rebuilt when either changes.
export function usePalette(theme: PluginTheme, source: PaletteSource): Palette {
  lastSource = source;
  return useMemo(() => buildPalette(theme.colors, source), [theme, source]);
}

// A root's theme with its palette attached, the same object until the theme or palette changes.
export function usePaletteTheme(given: PluginTheme, source: PaletteSource): PluginTheme {
  // Paseo hands a screen a new theme object with the same colours when the screen is covered or
  // shown again: kept as the one before, so memoised components (the board's cards) don't all
  // redraw for nothing (issue #135).
  const last = useRef(given);
  if (last.current !== given && !sameTheme(last.current, given)) last.current = given;
  const theme = last.current;
  const palette = usePalette(theme, source);
  return useMemo(() => withPalette(theme, palette), [theme, palette]);
}

// Same keys and values, one level of objects deep (a theme's colours).
export function sameTheme(a: object, b: object): boolean {
  const left = a as Record<string, unknown>;
  const right = b as Record<string, unknown>;
  const keys = Object.keys(left);
  if (keys.length !== Object.keys(right).length) return false;
  for (const key of keys) {
    const x = left[key];
    const y = right[key];
    if (x === y) continue;
    if (!x || !y || typeof x !== "object" || typeof y !== "object") return false;
    const inner = Object.keys(x);
    if (inner.length !== Object.keys(y).length) return false;
    if (inner.some((name) => (x as Record<string, unknown>)[name] !== (y as Record<string, unknown>)[name])) return false;
  }
  return true;
}

// Paseo themes the plugin contributes (index.client.tsx): "Multica Light" and "Multica Dark", for
// Paseo's own chrome around these screens. Optional: Paseo's theme setting lists them, nothing picks
// them. Paseo's theme takes opaque colours, so Multica's translucent dark borders are given as the
// colour they make on Multica's dark surface.
export const PASEO_THEMES = [
  {
    id: "multica-light",
    name: "Multica Light",
    appearance: "light",
    colors: {
      background: "#fbfbfb",
      foreground: "#09090b",
      raised: "#ffffff",
      control: "#f4f4f5",
      border: "#e4e4e7",
      accent: "#0070e3",
      mutedForeground: "#64646e",
      ring: "#9f9fa9",
      sidebar: "#f3f3f4",
      sidebarHover: "#e9e9eb",
      sidebarSelected: "#e9e9eb",
      surface3: "#eeeef0",
      surface4: "#e4e4e7",
      foregroundExtraMuted: "#81818b",
    },
  },
  {
    id: "multica-dark",
    name: "Multica Dark",
    appearance: "dark",
    colors: {
      background: "#111114",
      foreground: "#fafafa",
      raised: "#1e1e21",
      control: "#27272a",
      border: "#2f2f32",
      accent: "#4390ee",
      mutedForeground: "#9f9fa9",
      ring: "#71717b",
      sidebar: "#0c0c0e",
      sidebarHover: "#27272a",
      sidebarSelected: "#27272a",
      surface3: "#2d2d31",
      surface4: "#3f3f46",
      foregroundExtraMuted: "#7f7f89",
    },
  },
] as const satisfies readonly PluginThemeContribution[];
