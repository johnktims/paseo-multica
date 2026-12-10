// Pull requests and tickets named in text (issue #126). Pure, so it can be tested without React.
//
// Paseo draws descriptions, comments and chat messages with its own Markdown component, which takes
// only the text: a plugin can't handle a press on a link in it, and Paseo routes no `paseo://` link
// to a plugin screen (the spike in issue #126). So the text is left exactly as written, and the
// plugin draws what it recognises as chips under it (client/link-chips.tsx), which open the plugin's
// own pull request and ticket screens.
//
// Recognised: GitHub pull request URLs (with /files, /commits, /checks and comment or thread
// anchors), the connection's Multica ticket URLs (`<app>/<workspace>/issues/<id or key>`), Multica
// issue mentions (`mention://issue/<id>`), the app's chat URLs (`<app>/<workspace>/chat?session=<id>`)
// and bare ticket keys whose prefix the connection uses
// ("LUM-12"). Never inside code blocks or inline code; a key inside a link or a URL is that link's.
// GitHub issue URLs and every other link stay as they are (the browser).

export interface LinkScope {
  // The connection's web app, as the CLI config gives it ("https://multica.example.com"); null
  // when unknown (a local connection, or an older host).
  appUrl: string | null;
  // The workspace's slug in the app's paths; null accepts any workspace under appUrl.
  workspaceSlug: string | null;
  // Ticket key prefixes in use on the connection ("LUM").
  prefixes: readonly string[];
}

export type PrTab = "conversation" | "files" | "checks";

export interface PrReference {
  kind: "pr";
  owner: string;
  repo: string;
  number: number;
  url: string;
  // The tab the URL pointed at, and its anchor without "#" ("discussion_r123"), if any.
  tab: PrTab | null;
  anchor: string | null;
}

export interface TicketReference {
  kind: "ticket";
  // The key ("LUM-12") and/or the Multica id; at least one is set.
  key: string | null;
  issueId: string | null;
  // Where it opens in the browser, when the text gave one.
  url: string | null;
  // A comment the URL points at (`#comment-<id>`, issue #127).
  commentId?: string;
}

// A Multica chat (issue #127: a "Copy link" from a chat, pasted somewhere): `<app>/<workspace>/chat?session=<id>`.
export interface ChatReference {
  kind: "chat";
  chatId: string;
  url: string;
}

export type Reference = PrReference | TicketReference | ChatReference;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const KEY = /^([A-Z][A-Z0-9]{0,9})-(\d{1,7})$/;

// A GitHub pull request URL, or null. Issue URLs, compare views and the like are null.
export function parsePrUrl(raw: string): PrReference | null {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return null;
  }
  if (url.protocol !== "https:" && url.protocol !== "http:") return null;
  if (url.hostname !== "github.com" && url.hostname !== "www.github.com") return null;
  const match = /^\/([A-Za-z0-9](?:[A-Za-z0-9-]{0,38}))\/([A-Za-z0-9._-]{1,100})\/pull\/(\d{1,9})(\/[^?#]*)?$/.exec(url.pathname);
  if (!match) return null;
  const [, owner, repo, digits, rest = ""] = match;
  const number = Number(digits);
  if (!Number.isSafeInteger(number) || number <= 0) return null;
  const anchor = url.hash.length > 1 ? decodeURIComponent(url.hash.slice(1)) : null;
  const sub = rest.replace(/\/+$/, "").split("/")[1] ?? "";
  let tab: PrTab | null = sub === "files" || sub === "commits" ? "files" : sub === "checks" ? "checks" : null;
  if (anchor && /^(discussion_r\d+|diff-[0-9a-f]+|r\d+)/.test(anchor)) tab = "files";
  else if (anchor && /^(issuecomment-\d+|pullrequestreview-\d+)$/.test(anchor)) tab = "conversation";
  return { kind: "pr", owner, repo, number, url: `https://github.com/${owner}/${repo}/pull/${number}${rest.replace(/\/+$/, "")}${url.hash}`, tab, anchor };
}

// A Multica ticket URL of the connection's app, or a Multica issue mention, or null.
export function parseTicketUrl(raw: string, scope: LinkScope): TicketReference | null {
  const mention = /^mention:\/\/issue\/([^/?#\s]+)$/i.exec(raw);
  if (mention) return ticketOf(decodeSafe(mention[1]), null);
  if (!scope.appUrl) return null;
  let url: URL;
  let app: URL;
  try {
    url = new URL(raw);
    app = new URL(scope.appUrl);
  } catch {
    return null;
  }
  if (url.origin !== app.origin) return null;
  const base = app.pathname.replace(/\/+$/, "");
  if (base && !url.pathname.startsWith(`${base}/`)) return null;
  const parts = url.pathname.slice(base.length).split("/").filter(Boolean).map(decodeSafe);
  // <workspace>/issues/<id or key>[/...]
  if (parts.length < 3 || parts[1] !== "issues") return null;
  if (scope.workspaceSlug && parts[0] !== scope.workspaceSlug) return null;
  const ticket = ticketOf(parts[2], url.href);
  const comment = /^#comment-([A-Za-z0-9-]{1,100})$/.exec(url.hash);
  return ticket && comment ? { ...ticket, commentId: comment[1] } : ticket;
}

// A chat URL of the connection's app, or null.
export function parseChatUrl(raw: string, scope: LinkScope): ChatReference | null {
  if (!scope.appUrl) return null;
  let url: URL;
  let app: URL;
  try {
    url = new URL(raw);
    app = new URL(scope.appUrl);
  } catch {
    return null;
  }
  if (url.origin !== app.origin) return null;
  const base = app.pathname.replace(/\/+$/, "");
  if (base && !url.pathname.startsWith(`${base}/`)) return null;
  const parts = url.pathname.slice(base.length).split("/").filter(Boolean).map(decodeSafe);
  if (parts.length !== 2 || parts[1] !== "chat") return null;
  if (scope.workspaceSlug && parts[0] !== scope.workspaceSlug) return null;
  const chatId = url.searchParams.get("session") ?? "";
  return UUID.test(chatId) ? { kind: "chat", chatId: chatId.toLowerCase(), url: url.href } : null;
}

function ticketOf(value: string, url: string | null): TicketReference | null {
  if (UUID.test(value)) return { kind: "ticket", key: null, issueId: value.toLowerCase(), url };
  const key = value.toUpperCase();
  if (KEY.test(key)) return { kind: "ticket", key, issueId: null, url };
  return null;
}

function decodeSafe(value: string): string {
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
}

// One id per target, so a PR or ticket named twice gets one chip.
export function referenceId(ref: Reference): string {
  if (ref.kind === "pr") return `pr:${ref.owner.toLowerCase()}/${ref.repo.toLowerCase()}#${ref.number}`;
  if (ref.kind === "chat") return `chat:${ref.chatId}`;
  return ref.key ? `ticket:${ref.key}` : `ticket-id:${ref.issueId}`;
}

// "lumen-demo/checkout-web#101", "LUM-12".
export function referenceLabel(ref: Reference): string {
  if (ref.kind === "pr") return `${ref.owner}/${ref.repo}#${ref.number}`;
  if (ref.kind === "chat") return "Chat";
  return ref.key ?? "Ticket";
}

// The text with code blanked out: fenced and indented code blocks and inline code spans become
// spaces (newlines kept), so nothing in them is recognised and positions still line up.
export function maskCode(text: string): string {
  const lines = text.split("\n");
  const out: string[] = [];
  let fence: { char: string; length: number } | null = null;
  let previousBlank = true;
  let inIndented = false;
  for (const line of lines) {
    if (fence) {
      const close = /^ {0,3}(`{3,}|~{3,})\s*$/.exec(line);
      if (close && close[1][0] === fence.char && close[1].length >= fence.length) fence = null;
      out.push(blank(line));
      continue;
    }
    const open = /^ {0,3}(`{3,}|~{3,})/.exec(line);
    if (open && !(open[1][0] === "`" && line.slice(open.index + open[0].length).includes("`"))) {
      fence = { char: open[1][0], length: open[1].length };
      out.push(blank(line));
      previousBlank = false;
      inIndented = false;
      continue;
    }
    const isBlank = line.trim() === "";
    const indented = /^( {4}|\t)/.test(line) && !isBlank;
    if (indented && (previousBlank || inIndented)) {
      inIndented = true;
      out.push(blank(line));
      previousBlank = false;
      continue;
    }
    if (!isBlank) inIndented = false;
    previousBlank = isBlank;
    out.push(maskInlineCode(line));
  }
  return out.join("\n");
}

function blank(text: string): string {
  return text.replace(/[^\n]/g, " ");
}

// Inline code: a run of n backticks up to the next run of exactly n. An unclosed run is literal.
function maskInlineCode(line: string): string {
  let result = "";
  let i = 0;
  while (i < line.length) {
    if (line[i] !== "`") {
      result += line[i];
      i += 1;
      continue;
    }
    let n = 0;
    while (line[i + n] === "`") n += 1;
    let j = i + n;
    let close = -1;
    while (j < line.length) {
      if (line[j] === "`") {
        let m = 0;
        while (line[j + m] === "`") m += 1;
        if (m === n) {
          close = j;
          break;
        }
        j += m;
      } else j += 1;
    }
    if (close < 0) {
      result += line.slice(i, i + n);
      i += n;
      continue;
    }
    result += blank(line.slice(i, close + n));
    i = close + n;
  }
  return result;
}

// Trailing punctuation isn't part of a bare URL ("see https://…/pull/1." or "(https://…/pull/1)").
export function trimUrl(url: string): string {
  let end = url;
  for (;;) {
    const last = end.at(-1);
    if (last && ".,;:!?*_~'\"".includes(last)) end = end.slice(0, -1);
    else if (last === ")" && count(end, "(") < count(end, ")")) end = end.slice(0, -1);
    else if (last === "]" && count(end, "[") < count(end, "]")) end = end.slice(0, -1);
    else return end;
  }
}

function count(text: string, char: string): number {
  return text.split(char).length - 1;
}

interface Found {
  at: number;
  ref: Reference;
}

// Every pull request and ticket the text names, in the order they first appear, once each.
export function findReferences(text: string, scope: LinkScope): Reference[] {
  if (!text) return [];
  let masked = maskCode(text);
  const found: Found[] = [];
  const consider = (at: number, raw: string) => {
    const ref = parsePrUrl(raw) ?? parseTicketUrl(raw, scope) ?? parseChatUrl(raw, scope);
    if (ref) found.push({ at, ref });
  };
  // A span already read (a link, a URL) is blanked so nothing inside it is read again.
  const take = (at: number, length: number) => {
    masked = masked.slice(0, at) + " ".repeat(length) + masked.slice(at + length);
  };
  // Link reference definitions: [label]: <url> "title"
  for (const match of masked.matchAll(/^ {0,3}\[[^\]\n]+\]:[ \t]*<?([^\s>]+)>?.*$/gm)) {
    consider(match.index, match[1]);
    take(match.index, match[0].length);
  }
  // Inline links and images: [text](url "title"). An image's target is not a reference.
  for (const match of masked.matchAll(/(!?)\[((?:[^\[\]\n]|\[[^\[\]\n]*\])*)\]\(\s*<?([^\s()<>]*(?:\([^\s()<>]*\)[^\s()<>]*)*)>?(?:\s+(?:"[^"\n]*"|'[^'\n]*'))?\s*\)/g)) {
    if (!match[1]) consider(match.index, match[3]);
    take(match.index, match[0].length);
  }
  // Autolinks: <https://…>
  for (const match of masked.matchAll(/<((?:https?|mention):\/\/[^\s<>]+)>/g)) {
    consider(match.index, match[1]);
    take(match.index, match[0].length);
  }
  // Bare URLs.
  for (const match of masked.matchAll(/\b(?:https?:\/\/|mention:\/\/)[^\s<>"'`]+/g)) {
    const url = trimUrl(match[0]);
    consider(match.index, url);
    take(match.index, match[0].length);
  }
  // Bare keys of a prefix the connection uses: not glued to a word, a path or another key.
  if (scope.prefixes.length > 0) {
    const prefixes = new Set(scope.prefixes);
    for (const match of masked.matchAll(/(^|[^\w\-/.#@:])([A-Z][A-Z0-9]{0,9})-(\d{1,7})(?![\w-]|\.\d)/g)) {
      if (!prefixes.has(match[2])) continue;
      found.push({ at: match.index + match[1].length, ref: { kind: "ticket", key: `${match[2]}-${Number(match[3])}`, issueId: null, url: null } });
    }
  }
  found.sort((a, b) => a.at - b.at);
  const seen = new Set<string>();
  const refs: Reference[] = [];
  for (const { ref } of found) {
    const id = referenceId(ref);
    if (seen.has(id)) continue;
    seen.add(id);
    refs.push(ref);
  }
  return refs;
}
