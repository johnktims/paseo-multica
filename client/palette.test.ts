import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { buildPalette, isDarkTheme, luminance, multicaPalette, paletteOf, paseoPalette, withPalette } from "./palette.ts";

// Issue #103: every colour on the plugin's screens comes from a palette role (client/palette.ts), so
// a screen can't reach past it to a theme token or a colour of its own.
const dir = import.meta.dirname;
const sources = readdirSync(dir)
  .filter((name) => (name.endsWith(".tsx") || name.endsWith(".ts")) && !name.endsWith(".test.ts") && name !== "palette.ts")
  .map((name) => ({ name, text: stripComments(readFileSync(join(dir, name), "utf8")) }));

function stripComments(text: string): string {
  return text.replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|[^:"'`])\/\/.*$/gm, "$1");
}

test("no client file reads theme.colors: they read palette roles", () => {
  const found = sources.flatMap(({ name, text }) => (/\btheme\.colors\b|PluginTheme\["colors"\]|\bcolors\.(surface[0-2]|foreground|foregroundMuted|accentForeground|statusSuccess|statusWarning|statusDanger)\b/.test(text) ? [name] : []));
  assert.deepEqual(found, [], "theme tokens outside client/palette.ts (use a role from paletteOf(theme))");
});

test("no client file writes a colour literal: hex, rgb() or hsl()", () => {
  const found = sources.flatMap(({ name, text }) => {
    const hits = text.match(/["'`]#[0-9a-fA-F]{3,8}["'`]|\b(rgba?|hsla?)\(/g);
    return hits ? [`${name}: ${hits.join(" ")}`] : [];
  });
  assert.deepEqual(found, [], "colour literals outside client/palette.ts");
});

// Issue #157: a Switch keeps the platform's own colours, as the board's Done switch does. The Jump to
// next switch set its thumb to the page colour on a control-coloured track, dark on dark in dark mode.
test("no Switch sets its own track or thumb colour", () => {
  const found = sources.flatMap(({ name, text }) => (/\b(trackColor|thumbColor|ios_backgroundColor|activeThumbColor|activeTrackColor)\b/.test(text) ? [name] : []));
  assert.deepEqual(found, [], "Switch colours overridden (use the plain Switch, as board-section.tsx does)");
});

const light = {
  surface0: "#ffffff",
  surface1: "#f6f6f6",
  surface2: "#ececec",
  border: "#dddddd",
  foreground: "#111111",
  foregroundMuted: "#666666",
  accent: "#20744a",
  accentForeground: "#ffffff",
  statusSuccess: "#1a7f37",
  statusWarning: "#9a6700",
  statusDanger: "#cf222e",
};
const dark = { ...light, surface0: "#121212", surface1: "#1c1c1c", surface2: "#262626", foreground: "#eeeeee" };

test("light or dark comes from the theme's page background", () => {
  assert.equal(isDarkTheme(light), false);
  assert.equal(isDarkTheme(dark), true);
  assert.equal(isDarkTheme({ surface0: "rgb(250, 250, 250)" }), false);
  assert.equal(isDarkTheme({ surface0: "rgba(24, 24, 27, 1)" }), true);
});

test("the Paseo palette is the theme's tokens, as the screens used them before roles", () => {
  const p = paseoPalette(light);
  assert.equal(p.page, light.surface0);
  assert.equal(p.surface, light.surface1);
  assert.equal(p.selected, light.surface2);
  assert.equal(p.text, light.foreground);
  assert.equal(p.textMuted, light.foregroundMuted);
  assert.equal(p.primary, light.accent);
  assert.equal(p.primaryText, light.accentForeground);
  assert.equal(p.status.done, light.accent);
  assert.equal(p.status.in_progress, light.statusWarning);
  assert.equal(p.host.statusDanger, light.statusDanger);
  // Every role is a colour the theme has, or the merged purple.
  const values = new Set(Object.values(light));
  for (const [role, value] of Object.entries(p)) {
    if (typeof value !== "string") continue;
    if (role === "merged" || value === "transparent") continue;
    assert.ok(values.has(value), `${role}: ${value}`);
  }
});

test("a theme handed down by a root carries its palette", () => {
  const theme = { colors: light };
  const p = paseoPalette(dark);
  assert.equal(paletteOf(withPalette(theme, p)), p);
  // A plain theme gets the default: Multica's colours, light or dark as the theme is.
  assert.equal(paletteOf(theme).page, "#fbfbfb");
  assert.equal(paletteOf({ colors: dark }).page, "#111114");
  assert.equal(buildPalette(light, "paseo").page, light.surface0);
});

// The colours measured from Multica's app, as issue #103 records them (light, dark).
const MEASURED: Record<string, [string, string]> = {
  page: ["#fbfbfb", "#111114"],
  surface: ["#ffffff", "#18181b"],
  popover: ["#ffffff", "#1e1e21"],
  hover: ["#f4f4f5", "#27272a"],
  selected: ["#eeeef0", "#2d2d31"],
  navActive: ["#e9e9eb", "#27272a"],
  text: ["#09090b", "#fafafa"],
  textMuted: ["#64646e", "#9f9fa9"],
  textFaint: ["#81818b", "#7f7f89"],
  border: ["#e4e4e7", "rgba(255, 255, 255, 0.10)"],
  divider: ["#ececef", "rgba(255, 255, 255, 0.06)"],
  inputBorder: ["#e4e4e7", "rgba(255, 255, 255, 0.15)"],
  focusRing: ["#9f9fa9", "#71717b"],
  primary: ["#18181b", "#e4e4e7"],
  primaryText: ["#fafafa", "#18181b"],
  brand: ["#0070e3", "#4390ee"],
  unread: ["#0070e3", "#4390ee"],
  link: ["#0070e3", "#4390ee"],
  info: ["#0073d5", "#0f92f7"],
  success: ["#1c882d", "#4aa651"],
  warning: ["#dca400", "#cb9400"],
  danger: ["#e7000b", "#ff6467"],
};

test("the Multica palette is Multica's measured colours, light and dark", () => {
  for (const [index, dark] of [false, true].entries()) {
    const p = multicaPalette(dark) as unknown as Record<string, string>;
    for (const [role, values] of Object.entries(MEASURED)) assert.equal(p[role], values[index], `${role} (${dark ? "dark" : "light"})`);
  }
  assert.equal(multicaPalette(false).status.done, "#0073d5");
  assert.equal(multicaPalette(true).priority.high, "#f67f2f");
});

function contrast(a: string, b: string): number {
  const [la, lb] = [luminance(a)!, luminance(b)!];
  return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05);
}

test("Multica's colours are readable: body text 4.5:1, other UI text 3:1, in both modes", () => {
  for (const dark of [false, true]) {
    const p = multicaPalette(dark);
    for (const background of [p.page, p.surface]) {
      assert.ok(contrast(p.text, background) >= 4.5, "text");
      assert.ok(contrast(p.textMuted, background) >= 4.5, "muted text");
      assert.ok(contrast(p.textFaint, background) >= 3, "faint text");
      assert.ok(contrast(p.link, background) >= 4.5, "links");
    }
    assert.ok(contrast(p.primaryText, p.primary) >= 4.5, "primary button");
    assert.ok(contrast(p.badgeText, p.badge) >= 3, "badge");
    assert.ok(contrast(p.onDanger, p.danger) >= 3, "text on danger");
    assert.ok(contrast(p.text, p.selected) >= 4.5, "text on a selected row");
  }
});

test("a theme with the same colours is the same theme (issue #135: Paseo hands a covered screen a new object)", async () => {
  const { sameTheme } = await import("./palette.ts");
  const theme = { colors: { surface0: "a", foreground: "b" } };
  assert.equal(sameTheme(theme, { colors: { surface0: "a", foreground: "b" } }), true);
  assert.equal(sameTheme(theme, { colors: { surface0: "a", foreground: "c" } }), false);
  assert.equal(sameTheme(theme, { colors: { surface0: "a" } }), false);
  assert.equal(sameTheme(theme, { colors: { surface0: "a", foreground: "b" }, extra: 1 }), false);
});
