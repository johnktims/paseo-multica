import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import ts from "typescript";

// Issue #102: every font size and weight on the plugin's screens comes from client/tokens.ts, the
// scale measured from Multica's app, so a screen can't drift back to its own sizes.
const dir = import.meta.dirname;
const sources = readdirSync(dir)
  .filter((name) => name.endsWith(".tsx"))
  .map((name) => ({ name, text: readFileSync(join(dir, name), "utf8") }));

// Where a raw size is right, and why.
const ALLOWED_FONT_SIZES: Record<string, number> = {
  // Initials and emoji scale with the avatar they sit in.
  "avatar.tsx": 1,
};

test("no screen sets its own font size: they spread a role from tokens.ts", () => {
  const found: string[] = [];
  for (const { name, text } of sources) {
    const count = text.match(/\bfontSize\s*:/g)?.length ?? 0;
    if (count !== (ALLOWED_FONT_SIZES[name] ?? 0)) found.push(`${name}: ${count}`);
  }
  assert.deepEqual(found, [], "font sizes outside client/tokens.ts (use ...font.<role>)");
});

test("no screen writes a font weight as a number: weight.regular, medium or semibold", () => {
  const found = sources.flatMap(({ name, text }) => (/fontWeight:[^,}]*"(\d00|bold)"/.test(text) ? [name] : []));
  assert.deepEqual(found, []);
});

test("the scale is Multica's: 11/15, 12/16, 13/18, 14/20, 16/24, 18/28, 24/32", () => {
  const tokens = readFileSync(join(dir, "tokens.ts"), "utf8");
  for (const [role, size, line] of [
    ["micro", 11, 15],
    ["caption", 12, 16],
    ["label", 13, 18],
    ["body", 14, 20],
    ["heading", 16, 24],
    ["title", 18, 28],
    ["display", 24, 32],
  ] as const) {
    assert.match(tokens, new RegExp(`\\b${role}: role\\(${size}, ${line}\\)`), role);
  }
});

// A Text that sets no role would draw in the host's default face and line height, beside Inter
// (on the web) in the rest of the screen. Nested Texts inherit their parent's, so only the outermost
// one of each run needs a role; a style held in a variable is checked where it is defined.
test("every outermost Text and TextInput spreads a role (font.* or mono.*)", () => {
  const found: string[] = [];
  for (const { name, text } of sources) {
    const file = ts.createSourceFile(name, text, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
    const visit = (node: ts.Node, inText: boolean) => {
      const opening = ts.isJsxElement(node) ? node.openingElement : ts.isJsxSelfClosingElement(node) ? node : null;
      let nested = inText;
      if (opening) {
        const tag = opening.tagName.getText(file);
        if (tag === "Text" || tag === "TextInput") {
          const style = opening.attributes.properties.find((prop) => ts.isJsxAttribute(prop) && prop.name.getText(file) === "style")?.getText(file) ?? "";
          const typed = /\.\.\.\(?[^)}]*\b(font|mono)\.|style=\{(chipText|inputStyle)\}|\.\.\.(titleStyle|input|inputStyle|chipText|buttonLabel)\b|fontSize/.test(style);
          if (!inText && !typed) found.push(`${name}:${file.getLineAndCharacterOfPosition(opening.getStart(file)).line + 1}`);
          if (tag === "Text") nested = true;
        }
      }
      ts.forEachChild(node, (child) => visit(child, nested));
    };
    visit(file, false);
  }
  assert.deepEqual(found, []);
});
