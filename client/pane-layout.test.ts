import assert from "node:assert/strict";
import { test } from "node:test";
import { chatPanelPlacement, headerActionsForm, inboxPanes, LIST_MIN, TICKET_PANE_MIN } from "./pane-layout.ts";

// Issue #157: the window less Paseo's sidebar (320) is what the chat host gets; the rail is 240.
const host = (windowWidth: number) => windowWidth - 320;

test("the chat panel sits beside the screen while it keeps the rail and a ticket pane, else over it", () => {
  assert.equal(chatPanelPlacement(host(1440)), "beside");
  assert.equal(chatPanelPlacement(host(1280)), "over");
  assert.equal(chatPanelPlacement(host(1024)), "over");
  assert.equal(chatPanelPlacement(1440), "beside");
  // Not measured yet: as before.
  assert.equal(chatPanelPlacement(0), "beside");
});

test("the inbox shows two panes while both keep their minimum, else the open one alone", () => {
  // 1440 with Paseo's sidebar: 880 beside the rail.
  assert.deepEqual(inboxPanes(880, true), { mode: "two", listWidth: 360 });
  assert.deepEqual(inboxPanes(880, false), { mode: "two", listWidth: 396 });
  // The chat panel beside it: 480 left, no room for both; the ticket keeps it all, with Back.
  assert.deepEqual(inboxPanes(480, true), { mode: "ticket", listWidth: 480 });
  assert.deepEqual(inboxPanes(480, false), { mode: "list", listWidth: 480 });
  // Just room for both: the list gives way to its minimum first.
  assert.deepEqual(inboxPanes(LIST_MIN + TICKET_PANE_MIN, true), { mode: "two", listWidth: LIST_MIN });
  assert.deepEqual(inboxPanes(760, true), { mode: "two", listWidth: 320 });
  for (const width of [720, 760, 880, 1200]) {
    const panes = inboxPanes(width, true);
    assert.ok(width - panes.listWidth >= TICKET_PANE_MIN, `ticket pane at ${width}`);
    assert.ok(panes.listWidth >= LIST_MIN, `list at ${width}`);
  }
});

test("the ticket header's actions become icons, then menu items, never cut off", () => {
  assert.equal(headerActionsForm(0), "buttons");
  assert.equal(headerActionsForm(520), "buttons");
  assert.equal(headerActionsForm(480), "icons");
  assert.equal(headerActionsForm(399), "menu");
});
