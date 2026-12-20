// The plugin's keyboard shortcuts, in one table. Registration (client/shortcut-runtime.tsx), the
// handlers' action ids, the shortcuts sheet and the Command Center items all come from it.
//
// Default keys follow Multica's own apps where Paseo leaves them free. Changed because Paseo 0.20
// already uses the key (see OVERVIEW.md, Keyboard shortcuts):
// - Search: Mod+K opens Paseo's Command Center, so it is `/`.
// - Toggle the properties panel: Mod+/ switches the model in Paseo (also outside its composer), so
//   it is Mod+I.
// - Show shortcuts: Paseo's own sheet is Shift+? too; ours takes it only on a Multica screen, and
//   pressing it again while ours is open reaches Paseo's.
// Pure (no React), so it is tested.

// Where a key works:
// - nav: anywhere on a Multica screen (board, inbox, ticket, pull request)
// - inbox: the inbox (list and its open ticket)
// - board: the board's cards (wide layouts)
// - ticket: an open ticket
// - pr: a pull request
// - composer: a focused comment box
// - search: the Search screen, while its input doesn't have focus
// - chat: the chat sheet open over a phone's screen
// - global: on any Paseo screen (issue #105: the chat's keys open it from outside Multica too)
export type ShortcutScope = "nav" | "inbox" | "sidebar-inbox" | "board" | "ticket" | "pr" | "composer" | "search" | "chat" | "global";

export const SHORTCUT_GROUPS = ["General", "Go to", "Search", "Inbox", "Board", "Issue", "Pull request", "Writing"] as const;
export type ShortcutGroup = (typeof SHORTCUT_GROUPS)[number];

// What an action does when no mounted screen takes it (the Command Center, or a key on another
// Multica screen): open a Multica section, a new issue, or toggle Jump to next.
export type ShortcutRun =
  | { kind: "section"; section: "search" | "inbox" | "working" | "prs" | "agents" | "board"; view?: "all"; projects?: boolean }
  | { kind: "create" }
  | { kind: "rapid" }
  | { kind: "paseo" }
  // Chat (issue #100): toggle the side panel (a phone opens the Chat screen), open it, or start a chat.
  | { kind: "chat"; action: "toggle" | "open" | "new" };

export interface ShortcutDef {
  // Stable across versions: Settings → Shortcuts keeps the user's keys under it.
  id: string;
  title: string;
  group: ShortcutGroup;
  // The default keys, in Paseo's combo syntax, or null for none.
  combo: string | null;
  scope: ShortcutScope;
  icon?: string;
  run?: ShortcutRun;
  // Listed in the Command Center.
  commandCenter?: boolean;
  keywords?: string[];
}

const go = (id: string, title: string, key: string, icon: string, run: ShortcutRun, commandCenter = true, keywords?: string[]): ShortcutDef => ({
  id: `go.${id}`,
  title,
  group: "Go to",
  combo: `G ${key}`,
  scope: "nav",
  icon,
  run,
  commandCenter,
  ...(keywords ? { keywords } : {}),
});


export const SHORTCUTS: readonly ShortcutDef[] = [
  { id: "issue.create", title: "New issue", group: "General", combo: "C", scope: "nav", icon: "Plus", run: { kind: "create" }, commandCenter: true, keywords: ["multica", "create", "ticket"] },
  { id: "search", title: "Search", group: "General", combo: "/", scope: "nav", icon: "Search", run: { kind: "section", section: "search" }, commandCenter: true, keywords: ["multica", "find", "tickets", "issues"] },
  { id: "shortcuts.help", title: "Show Multica shortcuts", group: "General", combo: "Shift+?", scope: "nav", icon: "Keyboard" },
  // Multica's own keys for chat: Mod+J toggles it, Mod+Shift+J starts one, G C goes to it. Paseo 0.20
  // leaves all three free. Mod keys work while typing, as in Multica (the composer can close it).
  // They work on every Paseo screen (issue #105): a Multica screen opens its chat in place, any other
  // screen opens the Multica screen with the chat open.
  { id: "chat.toggle", title: "Toggle chat", group: "General", combo: "Mod+J", scope: "global", icon: "MessageCircle", run: { kind: "chat", action: "toggle" }, commandCenter: true, keywords: ["multica", "chat", "agent", "ask"] },
  { id: "chat.new", title: "New chat", group: "General", combo: "Mod+Shift+J", scope: "global", icon: "MessageCirclePlus", run: { kind: "chat", action: "new" }, commandCenter: true, keywords: ["multica", "chat", "agent", "ask"] },
  { id: "chat.open", title: "Chat with an agent", group: "General", combo: null, scope: "global", icon: "MessageCircle", run: { kind: "chat", action: "open" }, commandCenter: true, keywords: ["multica", "chat", "agent", "ask", "tell"] },
  // Closes the chat sheet over a phone's screen (a phone or tablet with a keyboard), even from its box.
  { id: "chat.close", title: "Close the chat", group: "General", combo: "Escape", scope: "chat" },
  { id: "rapid.toggle", title: "Toggle Jump to next", group: "General", combo: "Shift+N", scope: "nav", icon: "FastForward", run: { kind: "rapid" }, commandCenter: true, keywords: ["multica", "rapid review"] },

  go("inbox", "Open Inbox", "I", "Inbox", { kind: "section", section: "inbox" }, true, ["multica", "notifications"]),
  { ...go("chat", "Open Chat", "C", "MessageCircle", { kind: "chat", action: "open" }, false), scope: "global" },
  go("issues", "Open Issues", "T", "LayoutDashboard", { kind: "section", section: "board", view: "all" }, true, ["multica", "board", "tickets"]),
  go("projects", "Open Projects", "P", "Folder", { kind: "section", section: "board", projects: true }, false),
  go("pull-requests", "Open Pull requests", "R", "GitPullRequest", { kind: "section", section: "prs" }, true, ["multica", "review"]),
  go("agents", "Open Agents", "A", "Bot", { kind: "section", section: "agents" }, true, ["multica"]),
  go("working", "Open Working", "W", "Activity", { kind: "section", section: "working" }, false),
  // The navigation's Paseo section (issue #63): expands it and shows the navigation.
  go("paseo", "Show Paseo workspaces", "S", "Layers", { kind: "paseo" }, false),

  // Outside the input. Inside it the arrow keys move and Enter opens (the input's own keys, see
  // client/search-view.tsx), since Paseo doesn't hold Enter or arrows back while you type.
  { id: "search.next", title: "Next result", group: "Search", combo: "J", scope: "search" },
  { id: "search.previous", title: "Previous result", group: "Search", combo: "K", scope: "search" },
  { id: "search.open", title: "Open result", group: "Search", combo: "O", scope: "search" },

  { id: "inbox.next", title: "Next notification", group: "Inbox", combo: "J", scope: "inbox" },
  { id: "inbox.previous", title: "Previous notification", group: "Inbox", combo: "K", scope: "inbox" },
  { id: "inbox.archive", title: "Archive", group: "Inbox", combo: "E", scope: "inbox" },
  { id: "sidebar-inbox.next", title: "Next sidebar notification", group: "Inbox", combo: "J", scope: "sidebar-inbox" },
  { id: "sidebar-inbox.previous", title: "Previous sidebar notification", group: "Inbox", combo: "K", scope: "sidebar-inbox" },
  { id: "sidebar-inbox.archive", title: "Archive sidebar notification", group: "Inbox", combo: "E", scope: "sidebar-inbox" },
  { id: "sidebar-inbox.unread", title: "Mark sidebar notification read or unread", group: "Inbox", combo: "U", scope: "sidebar-inbox" },
  { id: "sidebar-inbox.undo", title: "Undo sidebar notification action", group: "Inbox", combo: "Z", scope: "sidebar-inbox" },
  { id: "inbox.snooze", title: "Snooze", group: "Inbox", combo: "H", scope: "inbox" },
  { id: "inbox.unread", title: "Mark read or unread", group: "Inbox", combo: "U", scope: "inbox" },
  { id: "inbox.undo", title: "Undo", group: "Inbox", combo: "Z", scope: "inbox" },
  // Issue #138. Multica's app has no keys for its inbox filters; F is Linear's filter key, and Shift+U
  // sits beside U (read or unread).
  { id: "inbox.filter", title: "Filter notifications", group: "Inbox", combo: "F", scope: "inbox" },
  { id: "inbox.unread-only", title: "Show only unread", group: "Inbox", combo: "Shift+U", scope: "inbox" },
  // Presets: ] and [ step through them ("All" first). Mod+1..9 and Alt+1..9 are Paseo's.
  { id: "inbox.preset-next", title: "Next saved filter", group: "Inbox", combo: "]", scope: "inbox" },
  { id: "inbox.preset-previous", title: "Previous saved filter", group: "Inbox", combo: "[", scope: "inbox" },

  { id: "board.next", title: "Next card", group: "Board", combo: "J", scope: "board" },
  { id: "board.previous", title: "Previous card", group: "Board", combo: "K", scope: "board" },
  { id: "board.open", title: "Open card", group: "Board", combo: "O", scope: "board" },

  { id: "ticket.status", title: "Change status", group: "Issue", combo: "S", scope: "ticket" },
  { id: "ticket.assignee", title: "Change assignee", group: "Issue", combo: "A", scope: "ticket" },
  { id: "ticket.priority", title: "Change priority", group: "Issue", combo: "P", scope: "ticket" },
  { id: "ticket.labels", title: "Change labels", group: "Issue", combo: "L", scope: "ticket" },
  { id: "ticket.due-date", title: "Change due date", group: "Issue", combo: "Shift+D", scope: "ticket" },
  { id: "ticket.project", title: "Move to project", group: "Issue", combo: "Shift+P", scope: "ticket" },
  { id: "ticket.reply", title: "Comment", group: "Issue", combo: "R", scope: "ticket" },
  { id: "ticket.command", title: "Run a command", group: "Issue", combo: "T", scope: "ticket" },
  // Issue #188: the up arrow on your newest comment still waiting behind a run that can take it.
  { id: "ticket.steer", title: "Send your queued comment to the current run", group: "Issue", combo: "Mod+Shift+U", scope: "ticket" },
  // Multica's app has "Copy issue link" with no key; this is Linear's, which Paseo leaves free.
  { id: "ticket.copy-link", title: "Copy link", group: "Issue", combo: "Mod+Shift+,", scope: "ticket" },
  { id: "ticket.next", title: "Next ticket", group: "Issue", combo: "J", scope: "ticket" },
  { id: "ticket.previous", title: "Previous ticket", group: "Issue", combo: "K", scope: "ticket" },
  { id: "ticket.properties", title: "Show or hide properties", group: "Issue", combo: "Mod+I", scope: "ticket" },

  { id: "pr.approve", title: "Approve", group: "Pull request", combo: "A", scope: "pr" },
  { id: "pr.comment", title: "Comment", group: "Pull request", combo: "R", scope: "pr" },
  { id: "pr.merge", title: "Merge", group: "Pull request", combo: "M", scope: "pr" },

  { id: "send", title: "Send (Enter also sends, unless set to Cmd/Ctrl+Enter in Multica settings)", group: "Writing", combo: "Mod+Enter", scope: "composer" },

];

export type ShortcutId = string;

export function shortcut(id: string): ShortcutDef {
  const found = SHORTCUTS.find((item) => item.id === id);
  if (!found) throw new Error(`Unknown shortcut ${id}`);
  return found;
}

// --- Combo syntax: Paseo's (`Mod+Shift+I`, `G I`), checked here so a typo fails a test, not a load ---

const MODIFIERS = new Set(["Mod", "Cmd", "Ctrl", "Alt", "Shift"]);
const NAMED_KEYS = new Set(["Space", "Enter", "Backspace", "Escape", "ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown", "Tab", "Delete", "Home", "End", "PageUp", "PageDown", "Insert", ...Array.from({ length: 12 }, (_, i) => `F${i + 1}`)]);
const SYMBOLS = new Set(["-", "=", "\\", "[", "]", ";", "'", ",", ".", "`", "/", "?"]);

function validKey(key: string): boolean {
  return /^[A-Z0-9]$/.test(key) || SYMBOLS.has(key) || NAMED_KEYS.has(key);
}

// One key with its modifiers, e.g. "Mod+Shift+I".
export function validStroke(stroke: string): boolean {
  const parts = stroke.split("+");
  if (parts.some((part) => part === "")) return false;
  const keys = parts.filter((part) => !MODIFIERS.has(part));
  const modifiers = parts.filter((part) => MODIFIERS.has(part));
  return keys.length === 1 && validKey(keys[0]) && new Set(modifiers).size === modifiers.length;
}

export function validCombo(combo: string): boolean {
  return combo.length > 0 && combo.split(" ").every(validStroke);
}

// True for keys that would type a character: Paseo keeps them from firing while you type.
export function typesText(combo: string): boolean {
  const first = combo.split(" ")[0].split("+");
  return !first.some((part) => part === "Mod" || part === "Cmd" || part === "Ctrl" || part === "Alt") && first.every((part) => part === "Shift" || /^[A-Z0-9]$/.test(part) || SYMBOLS.has(part));
}

// Pairs of actions that share keys in one scope (a chord and its prefix count too).
export function comboClashes(table: readonly ShortcutDef[]): string[] {
  const clashes: string[] = [];
  for (let i = 0; i < table.length; i += 1) {
    for (let j = i + 1; j < table.length; j += 1) {
      const a = table[i];
      const b = table[j];
      // A global key reaches every scope.
      if (!a.combo || !b.combo || (a.scope !== b.scope && a.scope !== "global" && b.scope !== "global")) continue;
      const left = a.combo.split(" ");
      const right = b.combo.split(" ");
      const shared = Math.min(left.length, right.length);
      if (left.slice(0, shared).join(" ") === right.slice(0, shared).join(" ")) clashes.push(`${a.id} / ${b.id} (${a.scope}: ${a.combo} / ${b.combo})`);
    }
  }
  return clashes;
}

// The sheet's groups, in order, with what each lists.
export function shortcutsByGroup(table: readonly ShortcutDef[] = SHORTCUTS): { group: ShortcutGroup; items: ShortcutDef[] }[] {
  return SHORTCUT_GROUPS.map((group) => ({ group, items: table.filter((item) => item.group === group) })).filter((entry) => entry.items.length > 0);
}
