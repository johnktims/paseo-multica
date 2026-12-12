// How the wide layouts share their width (issue #157): the chat panel, the inbox's list and ticket
// panes, and the ticket header's actions. Each pane has a width under which it stops being usable;
// below it something gives way in a set order instead of every pane being squeezed (the ticket pane
// was once 210 px beside the chat panel, its Archive cut off):
//
// - the chat panel sits beside the screen while the screen keeps the rail and a usable ticket pane,
//   else it floats over the screen's right side;
// - the inbox shows the list and the ticket while both keep their minimum, else one of them (the
//   ticket with Back to the list when one is open);
// - the ticket header's Snooze and Archive become icons, then items of its "…" menu.
// Pure, so it is tested (pane-layout.test.ts); measure.mjs checks the result at 1440, 1280 and 1024.

// The plugin's navigation rail on wide layouts (screen.tsx).
export const RAIL_WIDTH = 240;
// The chat side panel: wider than the ticket's properties (300).
export const CHAT_PANEL_WIDTH = 400;
// The narrowest a ticket pane is readable at: a comment's lines, the composer and the header's
// title beside its buttons.
export const TICKET_PANE_MIN = 440;
// The inbox list: its width beside a ticket, and the narrowest it keeps a row's title and its tabs.
export const LIST_WIDTH = 360;
export const LIST_MIN = 280;

// Beside: the screen keeps the rail and a ticket pane's minimum next to the panel.
export function chatPanelPlacement(hostWidth: number): "beside" | "over" {
  if (hostWidth <= 0) return "beside";
  return hostWidth - CHAT_PANEL_WIDTH >= RAIL_WIDTH + TICKET_PANE_MIN ? "beside" : "over";
}

export interface InboxPanes {
  // "two": the list and the ticket (or the empty pane); "list" or "ticket": that pane alone.
  mode: "two" | "list" | "ticket";
  // The list's width in "two" mode.
  listWidth: number;
}

// `width`: the inbox's own width (beside the rail, less the chat panel when it sits beside).
export function inboxPanes(width: number, selected: boolean): InboxPanes {
  if (width <= 0 || width >= LIST_MIN + TICKET_PANE_MIN) {
    // Nothing open: the list takes 45 %, as before; a ticket open gets the room the list leaves.
    const listWidth = selected ? Math.max(LIST_MIN, Math.min(LIST_WIDTH, width - TICKET_PANE_MIN)) : Math.max(LIST_MIN, Math.round(width * 0.45));
    return { mode: "two", listWidth: width <= 0 ? LIST_WIDTH : listWidth };
  }
  return { mode: selected ? "ticket" : "list", listWidth: width };
}

// The ticket header's own actions (the inbox's Snooze and Archive) by the page's width: labelled
// buttons, icons, or items of the "…" menu. Never cut off.
export const HEADER_ICONS_BELOW = 520;
export const HEADER_MENU_BELOW = 400;

export function headerActionsForm(pageWidth: number): "buttons" | "icons" | "menu" {
  if (pageWidth <= 0 || pageWidth >= HEADER_ICONS_BELOW) return "buttons";
  return pageWidth >= HEADER_MENU_BELOW ? "icons" : "menu";
}
