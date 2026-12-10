import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { isDarkTheme, paletteOf, paseoPalette, withPalette } from "./palette.ts";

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
    if (role === "merged") continue;
    assert.ok(values.has(value), `${role}: ${value}`);
  }
});

test("a theme handed down by a root carries its palette", () => {
  const theme = { colors: light };
  const p = paseoPalette(dark);
  assert.equal(paletteOf(withPalette(theme, p)), p);
  assert.equal(paletteOf(theme).page, light.surface0);
});
