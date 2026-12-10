// The chat that is one tap away on every Multica screen (issue #105): which conversation it opens,
// what its button says, and where the phone's floating button sits. Pure, so it is tested.
import type { ChatPanelPrefs } from "../shared/contracts.ts";
import { ticketDraftPrefix } from "./drafts.ts";
import { chatLane } from "./outbox.ts";
import { parseSourceKey } from "./source-key.ts";

export interface ChatPlace {
  // The chat's source key (source-key.ts) and id.
  source: string;
  chatId: string;
}

const hostOf = (sourceKey: string) => parseSourceKey(sourceKey).hostId;

// What the panel opens on. A screen that shows one host's record (a ticket, a pull request) opens the
// chat shown last on that host, or the list when you left that host's chat for the list (or never had
// one there and the last chat was elsewhere). A merged view (the board, the inbox over several hosts)
// opens the chat used last, whatever its host. Only chats whose host and connection are on show.
export function chatToShow(prefs: ChatPanelPrefs, viewHost: string | null, shown: ReadonlySet<string>): ChatPlace | null {
  const visible = (place: ChatPlace | null | undefined) => (place && shown.has(place.source) ? place : null);
  if (viewHost !== null) {
    if (Object.prototype.hasOwnProperty.call(prefs.byHost, viewHost)) return visible(prefs.byHost[viewHost]);
    const last = visible(prefs.last);
    return last && hostOf(last.source) === viewHost ? last : null;
  }
  return visible(prefs.last);
}

// The panel moved to `next` (a chat), or back to the list from the chat `from`: remembered as the
// last one, and as its host's.
export function rememberChat(prefs: ChatPanelPrefs, next: ChatPlace | null, from: ChatPlace | null): ChatPanelPrefs {
  const host = next ? hostOf(next.source) : from ? hostOf(from.source) : null;
  return { ...prefs, last: next, byHost: host === null ? prefs.byHost : { ...prefs.byHost, [host]: next } };
}

// The draft a chat's message box keeps (drafts.ts): the same key the box writes (ticket-composer.tsx,
// with the chat's outbox lane as its issue), so closing the panel or the sheet, or leaving the screen,
// keeps what was typed.
export function chatDraftKey(sourceKey: string, chatId: string): string {
  return ticketDraftPrefix(sourceKey, chatLane(chatId));
}

// The button's badge: unread replies over the shown hosts, and whether an agent is replying now.
export interface ChatButtonState {
  unread: number;
  replying: boolean;
  // Read out with the button's label ("Chat").
  value: string;
}

export function chatButtonState(rows: readonly { chat: { unread: number; replying: boolean } }[]): ChatButtonState {
  const unread = rows.reduce((sum, row) => sum + Math.max(0, row.chat.unread), 0);
  const replying = rows.some((row) => row.chat.replying);
  const parts = [unread ? `${unread} unread` : "", replying ? "an agent is replying" : ""].filter(Boolean);
  return { unread, replying, value: parts.join(", ") };
}

// Whether the chat button shows: some shown host has a Multica connection with chats and can be
// reached now. `reserve`: the wide layout keeps the button's place in each screen's top row while
// the first answers are on their way, so it doesn't appear later and push the row's controls aside
// (a host with only a local connection drops it once it answers).
export function chatAvailability(input: { supportedHosts: readonly string[]; staleHosts: readonly string[]; loading: boolean }): { available: boolean; reserve: boolean } {
  const reachable = input.supportedHosts.filter((host) => !input.staleHosts.includes(host));
  const available = reachable.length > 0;
  return { available, reserve: available || (input.loading && input.supportedHosts.length === 0) };
}

// The phone's floating button: its bottom edge this far above the screen's bottom, clear of whatever
// the screen docks there (the comment box, the Latest pill, the Undo row: each reports its height),
// or null while it is hidden (the keyboard is up, or the sheet is open).
export const FAB_SIZE = 48;
export const FAB_GAP = 12;

export function fabBottom(clearances: readonly number[], hidden: boolean): number | null {
  if (hidden) return null;
  return Math.max(0, ...clearances) + FAB_GAP;
}

// The wide layout's panel, kept in the device's view settings so every Multica screen shows the same
// one: opened, closed (which also collapses it) or toggled from any screen, expanded over the screen
// or back to the side.
export type PanelAction = { kind: "open" } | { kind: "close" } | { kind: "toggle" } | { kind: "expand"; expanded: boolean };

export function panelAfter(prefs: ChatPanelPrefs, action: PanelAction): ChatPanelPrefs {
  switch (action.kind) {
    case "open":
      return prefs.open ? prefs : { ...prefs, open: true };
    case "close":
      return { ...prefs, open: false, expanded: false };
    case "toggle":
      return prefs.open ? { ...prefs, open: false, expanded: false } : { ...prefs, open: true };
    case "expand":
      return { ...prefs, open: true, expanded: action.expanded };
  }
}
