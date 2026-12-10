import assert from "node:assert/strict";
import { test } from "node:test";
import { comboClashes, SHORTCUT_GROUPS, SHORTCUTS, shortcutsByGroup, typesText, validCombo, type ShortcutDef } from "./shortcuts.ts";

// Paseo's bare ids: lowercase words joined by dots, kept across versions.
const BARE_ID = /^[a-z][a-z0-9-]*(?:\.[a-z0-9-]+)*$/;
// Command Center item ids allow no dots.
const ITEM_ID = /^[a-z][a-z0-9-]*$/;

test("action ids are unique and Paseo-shaped", () => {
  const ids = SHORTCUTS.map((item) => item.id);
  assert.equal(new Set(ids).size, ids.length);
  for (const id of ids) assert.match(id, BARE_ID);
  for (const item of SHORTCUTS.filter((entry) => entry.commandCenter)) assert.match(item.id.replace(/\./g, "-"), ITEM_ID);
});

test("every default combo parses", () => {
  for (const item of SHORTCUTS) if (item.combo) assert.ok(validCombo(item.combo), `${item.id}: ${item.combo}`);
  assert.equal(validCombo("Mod+Shift+I"), true);
  assert.equal(validCombo("G I"), true);
  assert.equal(validCombo("Shift+?"), true);
  assert.equal(validCombo("Mod+"), false);
  assert.equal(validCombo("Mod+Shift"), false);
  assert.equal(validCombo("g i"), false);
  assert.equal(validCombo("Hyper+K"), false);
});

test("no two actions share keys within a scope", () => {
  assert.deepEqual(comboClashes(SHORTCUTS), []);
});

test("the clash check catches a shared key and a chord's prefix", () => {
  const def = (id: string, combo: string): ShortcutDef => ({ id, title: id, group: "General", combo, scope: "nav" });
  assert.equal(comboClashes([def("a", "C"), def("b", "C")]).length, 1);
  assert.equal(comboClashes([def("a", "G"), def("b", "G I")]).length, 1);
  assert.equal(comboClashes([def("a", "G I"), def("b", "G M")]).length, 0);
  assert.equal(comboClashes([def("a", "J"), { ...def("b", "J"), scope: "inbox" }]).length, 0);
});

test("the defaults stay off keys Paseo 0.20 already uses", () => {
  // Command Center, sidebar, model switch, settings, workspace and tab digits.
  const taken = ["Mod+K", "Mod+B", "Mod+/", "Mod+,", "Mod+.", "Mod+E", "Mod+L", "Mod+P", "Mod+T", "Mod+W", "Mod+N", "Mod+O", "Mod+D", "Mod+Z"];
  for (let digit = 1; digit <= 9; digit += 1) taken.push(`Mod+${digit}`, `Alt+${digit}`);
  for (const item of SHORTCUTS) assert.ok(!taken.includes(item.combo ?? ""), `${item.id} uses ${item.combo}`);
});

test("single keys are ones Paseo keeps from firing while you type", () => {
  for (const item of SHORTCUTS) {
    // The composer's keys, and Esc closing the chat sheet, are meant to work from inside a text field.
    if (!item.combo || item.scope === "composer" || item.id === "chat.close") continue;
    // Anything else would reach the shortcut from inside a text field (Enter, arrows), so it needs a modifier.
    assert.ok(typesText(item.combo) || /^(Mod|Cmd|Ctrl|Alt)\+/.test(item.combo), `${item.id}: ${item.combo}`);
  }
  assert.equal(typesText("Shift+D"), true);
  assert.equal(typesText("Enter"), false);
  assert.equal(typesText("Mod+I"), false);
});

test("the Command Center lists the main destinations, Search, New issue, chat and Jump to next", () => {
  const listed = SHORTCUTS.filter((item) => item.commandCenter).map((item) => item.id);
  assert.deepEqual(listed.sort(), ["chat.new", "chat.open", "chat.toggle", "go.agents", "go.inbox", "go.issues", "go.my-issues", "go.pull-requests", "issue.create", "rapid.toggle", "search"]);
  for (const item of SHORTCUTS.filter((entry) => entry.commandCenter)) assert.ok(item.run, `${item.id} needs a run for the Command Center`);
});

test("send is Mod+Enter in the composer scope", () => {
  const send = SHORTCUTS.find((item) => item.id === "send");
  assert.equal(send?.combo, "Mod+Enter");
  assert.equal(send?.scope, "composer");
});

test("the sheet's groups cover every action, in order", () => {
  const groups = shortcutsByGroup();
  assert.deepEqual(
    groups.map((entry) => entry.group),
    SHORTCUT_GROUPS.filter((group) => SHORTCUTS.some((item) => item.group === group)),
  );
  assert.equal(groups.reduce((sum, entry) => sum + entry.items.length, 0), SHORTCUTS.length);
});

test("chat uses Multica's keys: Mod+J, Mod+Shift+J and G C", () => {
  const combo = (id: string) => SHORTCUTS.find((item) => item.id === id)?.combo;
  assert.equal(combo("chat.toggle"), "Mod+J");
  assert.equal(combo("chat.new"), "Mod+Shift+J");
  assert.equal(combo("go.chat"), "G C");
});

test("the chat's keys and its Command Center row work from any Paseo screen (issue #105)", () => {
  const scope = (id: string) => SHORTCUTS.find((item) => item.id === id)?.scope;
  for (const id of ["chat.toggle", "chat.new", "go.chat", "chat.open"]) assert.equal(scope(id), "global", id);
  assert.equal(SHORTCUTS.find((item) => item.id === "chat.open")?.title, "Chat with an agent");
  assert.equal(scope("chat.close"), "chat");
  // A global key clashes with the same key in any scope.
  const def = (id: string, combo: string, scope: ShortcutDef["scope"]): ShortcutDef => ({ id, title: id, group: "General", combo, scope });
  assert.equal(comboClashes([def("a", "Mod+J", "global"), def("b", "Mod+J", "ticket")]).length, 1);
  assert.equal(comboClashes([def("a", "G C", "global"), def("b", "G I", "nav")]).length, 0);
});
