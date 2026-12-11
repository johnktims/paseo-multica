// The page behind the chat (issue #156): the ticket or pull request the chat was opened over. Multica's
// own chat composer offers it as a removable chip and sends it ahead of the message as a mention:
// `[LUM-1](mention://issue/<id>)` and a blank line (what the app sends, and what the server's chat
// title skips, so the chat is named from what you wrote). A pull request has no mention type, so it
// is a plain link after the message, which keeps the title yours too. Another connection can't
// resolve a Multica id, so a local chat, or a chat on another host, gets the key and title as text on
// a "Context:" line, which the local chat's title skips as well.
export interface ChatPage {
  kind: "issue" | "pr";
  // Stable per page: the ticket's id, or "repo#number".
  id: string;
  // What the chip says: "LUM-1", "acme/web#101".
  label: string;
  title: string;
  // A pull request's address.
  url?: string;
  // Where the page lives, as a source key (hostId and connection).
  source: string;
}

// What the chat is sent to: whether it is a Multica chat on the page's own host and connection.
export interface PageTarget {
  source: string;
  local: boolean;
}

export const CONTEXT_LINE = /^Context: /;
const MENTIONS_ONLY = /^(?:\[(?:\\.|[^\]\\])*\]\(mention:\/\/[^)]*\)\s*)+$/;

export const escapeLabel = (text: string) => text.replace(/[[\]\\()]/g, (ch) => `\\${ch}`);

function oneLine(text: string): string {
  return text.replace(/\s+/g, " ").trim();
}

export function pageReference(page: ChatPage, target: PageTarget): { prefix: string; suffix: string } {
  const sameMultica = !target.local && target.source === page.source;
  if (sameMultica && page.kind === "issue") return { prefix: `[${escapeLabel(page.label)}](mention://issue/${page.id})\n\n`, suffix: "" };
  if (sameMultica && page.url) return { prefix: "", suffix: `\n\n[${escapeLabel(page.label)}](${page.url})` };
  const title = oneLine(page.title);
  return { prefix: `Context: ${page.label}${title ? ` "${title}"` : ""}\n\n`, suffix: "" };
}

export function withPage(content: string, page: ChatPage | null, target: PageTarget): string {
  if (!page) return content;
  const { prefix, suffix } = pageReference(page, target);
  return `${prefix}${content}${suffix}`;
}

// The line a chat is named from: the first one that isn't only a mention or a Context line.
export function titleLine(text: string): string {
  const lines = text.split("\n").map((line) => line.trim()).filter(Boolean);
  return lines.find((line) => !MENTIONS_ONLY.test(line) && !CONTEXT_LINE.test(line)) ?? lines[0] ?? "";
}

// The chip's text: "LUM-1 · Retry failed card payments".
export function chipText(page: ChatPage): string {
  const title = oneLine(page.title);
  return title ? `${page.label} · ${title}` : page.label;
}

// The message without the context a page put ahead of it (its mention or Context line).
export function withoutContext(text: string): string {
  const lines = text.split("\n");
  let at = 0;
  while (at < lines.length && (!lines[at]!.trim() || MENTIONS_ONLY.test(lines[at]!.trim()) || CONTEXT_LINE.test(lines[at]!.trim()))) at += 1;
  return at >= lines.length ? text : lines.slice(at).join("\n");
}
