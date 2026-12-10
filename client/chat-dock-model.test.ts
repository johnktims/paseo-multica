import assert from "node:assert/strict";
import { test } from "node:test";
import { CHAT_PANEL_DEFAULTS, viewSettings } from "../shared/contracts.ts";
import { readDraft, writeDraft } from "./drafts.ts";
import { chatAvailability, chatButtonState, chatDraftKey, chatToShow, fabBottom, FAB_GAP, panelAfter, rememberChat } from "./chat-dock-model.ts";

const shown = new Set(["laptop", "build", "build/ops"]);

test("the panel opens, closes and toggles the same way from any screen, and closing collapses it", () => {
  let prefs = CHAT_PANEL_DEFAULTS;
  prefs = panelAfter(prefs, { kind: "toggle" });
  assert.equal(prefs.open, true);
  prefs = panelAfter(prefs, { kind: "expand", expanded: true });
  assert.deepEqual([prefs.open, prefs.expanded], [true, true]);
  prefs = panelAfter(prefs, { kind: "toggle" });
  assert.deepEqual([prefs.open, prefs.expanded], [false, false]);
  prefs = panelAfter(prefs, { kind: "open" });
  assert.equal(panelAfter(prefs, { kind: "open" }), prefs, "opening an open panel changes nothing");
  assert.deepEqual(panelAfter(prefs, { kind: "close" }), { ...prefs, open: false, expanded: false });
});

test("the panel's place survives as the device's view settings, and older settings read as closed", () => {
  const stored = viewSettings.schema.parse({ chat: { open: true, last: { source: "laptop", chatId: "c1" } } });
  assert.deepEqual(stored.chat, { open: true, expanded: false, last: { source: "laptop", chatId: "c1" }, byHost: {} });
  assert.deepEqual(viewSettings.schema.parse({ chat: { open: "yes", byHost: 3 } }).chat, CHAT_PANEL_DEFAULTS);
  assert.deepEqual(viewSettings.schema.parse({}).chat, CHAT_PANEL_DEFAULTS);
});

test("a record's screen opens its host's last chat; a merged view the last one used", () => {
  let prefs = CHAT_PANEL_DEFAULTS;
  prefs = rememberChat(prefs, { source: "laptop", chatId: "a1" }, null);
  prefs = rememberChat(prefs, { source: "build/ops", chatId: "b1" }, null);
  assert.deepEqual(chatToShow(prefs, null, shown), { source: "build/ops", chatId: "b1" });
  assert.deepEqual(chatToShow(prefs, "laptop", shown), { source: "laptop", chatId: "a1" });
  assert.deepEqual(chatToShow(prefs, "build", shown), { source: "build/ops", chatId: "b1" });
  // Back to the list from the build host's chat: its screens open the list, the laptop's keep theirs.
  prefs = rememberChat(prefs, null, { source: "build/ops", chatId: "b1" });
  assert.equal(chatToShow(prefs, "build", shown), null);
  assert.equal(chatToShow(prefs, null, shown), null);
  assert.deepEqual(chatToShow(prefs, "laptop", shown), { source: "laptop", chatId: "a1" });
});

test("a host with no chat of its own yet opens the list, and a host off show is never opened", () => {
  const prefs = rememberChat(CHAT_PANEL_DEFAULTS, { source: "laptop", chatId: "a1" }, null);
  assert.equal(chatToShow(prefs, "build", shown), null);
  assert.equal(chatToShow(prefs, null, new Set(["build"])), null);
  assert.equal(chatToShow(prefs, "laptop", new Set(["build"])), null);
});

test("a chat's draft is kept under the key its message box writes, whatever is mounted", () => {
  const key = chatDraftKey("laptop", "c1");
  assert.equal(key, "ticket:laptop:chat:c1:");
  writeDraft(key, "half a thought");
  // The box, the sheet and the screen can all go away: the draft stays for the session.
  assert.equal(readDraft(key), "half a thought");
  assert.notEqual(chatDraftKey("laptop", "c2"), key);
  assert.notEqual(chatDraftKey("build", "c1"), key);
  writeDraft(key, "");
  assert.equal(readDraft(key), undefined);
});

test("the button counts unread replies and says when an agent is replying", () => {
  const row = (unread: number, replying = false) => ({ chat: { unread, replying } });
  assert.deepEqual(chatButtonState([]), { unread: 0, replying: false, value: "" });
  assert.deepEqual(chatButtonState([row(2), row(1, true)]), { unread: 3, replying: true, value: "3 unread, an agent is replying" });
  assert.deepEqual(chatButtonState([row(0, true)]), { unread: 0, replying: true, value: "an agent is replying" });
});

test("the button shows while a reachable host has chats; the wide column waits for the first answers", () => {
  assert.deepEqual(chatAvailability({ supportedHosts: [], staleHosts: [], loading: true }), { available: false, reserve: true });
  assert.deepEqual(chatAvailability({ supportedHosts: [], staleHosts: [], loading: false }), { available: false, reserve: false });
  assert.deepEqual(chatAvailability({ supportedHosts: ["laptop"], staleHosts: ["laptop"], loading: false }), { available: false, reserve: false });
  assert.deepEqual(chatAvailability({ supportedHosts: ["laptop", "build"], staleHosts: ["build"], loading: false }), { available: true, reserve: true });
});

test("the floating button sits above everything docked at the bottom, and hides with the keyboard", () => {
  assert.equal(fabBottom([], false), FAB_GAP);
  assert.equal(fabBottom([120, 164], false), 164 + FAB_GAP);
  assert.equal(fabBottom([120], true), null);
});
