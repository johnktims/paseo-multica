// The plugin's colours, by role (issue #103). Every colour in client/*.tsx comes from a Palette
// (client/palette.test.ts checks that no other client file names a theme token or a colour literal).
//
// A role says what a colour is for ("the background of a selected row"), not which token it is.
// Each role has a value from Paseo's theme (paseoPalette: what the plugin drew before roles
// existed, so it follows whichever Paseo theme the user picked).
//
// Components read the palette with paletteOf(theme). The screen roots (index.client.tsx) call
// usePalette(theme) and hand their tree a theme that carries the palette, so a change reaches every
// component at once, memoised ones included.
import type { PluginTheme } from "@getpaseo/plugin";
import { useMemo } from "react";
import type { ViewStyle } from "react-native";

type ThemeColors = PluginTheme["colors"];

// The theme tokens a host can be tinted with (client/host-color.ts stores these names).
export type HostTint = "accent" | "statusWarning" | "statusDanger" | "statusSuccess" | "foregroundMuted";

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
  // A small chip on a card (project, labels).
  chip: string;
  // A board column behind its cards.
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
  danger: string;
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
  priorityUrgent: string;
  // A priority bar that is filled, and one that isn't.
  priorityBar: string;
  priorityBarEmpty: string;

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
    column: colors.surface0,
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
    danger: colors.statusDanger,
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
    priorityUrgent: colors.statusDanger,
    priorityBar: colors.foregroundMuted,
    priorityBarEmpty: colors.border,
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

// The palette for a theme. Built once per theme object.
const built = new WeakMap<object, Palette>();
export function buildPalette(colors: ThemeColors): Palette {
  let palette = built.get(colors);
  if (!palette) {
    palette = paseoPalette(colors);
    built.set(colors, palette);
  }
  return palette;
}

// A theme that carries its palette: what the screen roots hand down. A component given a plain theme
// (one that didn't come through a root) gets the palette built from its colours.
const attached = new WeakMap<object, Palette>();

export function withPalette(theme: PluginTheme, palette: Palette): PluginTheme {
  const carrier: PluginTheme = { colors: theme.colors };
  attached.set(carrier, palette);
  return carrier;
}

export function paletteOf(theme: PluginTheme): Palette {
  return attached.get(theme) ?? buildPalette(theme.colors);
}

// The palette for a screen root's theme, rebuilt when the theme changes.
export function usePalette(theme: PluginTheme): Palette {
  return useMemo(() => paletteOf(theme), [theme]);
}

// A root's theme with its palette attached, the same object until the theme or palette changes.
export function usePaletteTheme(theme: PluginTheme): PluginTheme {
  const palette = usePalette(theme);
  return useMemo(() => withPalette(theme, palette), [theme, palette]);
}
