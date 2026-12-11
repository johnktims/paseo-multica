// Chat with an agent outside any ticket (issue #100): the pure parts, so they are tested. What the
// list, the conversation and "Make this a ticket" show; client/chat-data.ts and chat-view.tsx use it.
import { titleLine } from "../shared/chat-page.ts";
import type { ChatMessage, ChatSummary } from "../shared/contracts.ts";
import { mergeNewestFirst } from "./host-selection.ts";
import { chatLane, type OutboxEntry } from "./outbox.ts";

export interface ChatRow {
  hostId: string;
  connection: string | null;
  chat: ChatSummary;
}

// Every shown host's chats in one list, newest activity first (as the inbox merges its rows).
export function mergeChats(lists: readonly { hostId: string; connection?: string | null; wave?: number; chats: readonly ChatSummary[] }[]): ChatRow[] {
  return mergeNewestFirst(
    lists.map((list) => ({ hostId: list.hostId, connection: list.connection ?? null, wave: list.wave, items: list.chats })),
    (chat) => chat.updatedAt,
  ).map(({ hostId, connection, item }) => ({ hostId, connection, chat: item }));
}

export function unreadTotal(lists: readonly { chats: readonly ChatSummary[] }[]): number {
  return lists.reduce((sum, list) => sum + list.chats.reduce((count, chat) => count + chat.unread, 0), 0);
}

// The list row's second line: who said the last thing, and what.
export function rowPreview(chat: ChatSummary): string {
  if (chat.replying) return `${chat.agentName} is replying…`;
  const last = chat.lastMessage;
  if (!last) return `Ask ${chat.agentName} anything`;
  if (last.failed) return `${chat.agentName}'s reply failed`;
  const text = plainText(last.text);
  return last.fromAgent ? text : `You: ${text}`;
}

// Markdown read as one line of plain text: no list markers, emphasis, code ticks, quotes or headings.
export function plainText(markdown: string): string {
  return markdown
    .split("\n")
    .map((line) => line.replace(/^\s*(?:[-*+]|\d+[.)]|>|#{1,6})\s+/, ""))
    .join(" ")
    .replace(/`([^`]+)`/g, "$1")
    .replace(/(^|[^\w])(\*\*|__|\*|_)(\S(?:.*?\S)?)\2(?=[^\w]|$)/g, "$1$3")
    .replace(/\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/\s+/g, " ")
    .trim();
}

// "38s", "2m 5s", "1h 3m".
export function duration(ms: number): string {
  const seconds = Math.max(0, Math.round(ms / 1000));
  if (seconds < 60) return `${seconds}s`;
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return seconds % 60 ? `${minutes}m ${seconds % 60}s` : `${minutes}m`;
  const hours = Math.floor(minutes / 60);
  return minutes % 60 ? `${hours}h ${minutes % 60}m` : `${hours}h`;
}

// The line under a message: how long the agent took, or for a message of yours still waiting, when
// the agent gets to it. Each message waits for its own turn behind the one in flight (Multica runs
// them one after another, never folded into the turn in progress).
export function messageHint(message: ChatMessage, agentName: string, aheadOfIt: number): string | null {
  if (message.fromAgent) {
    if (message.failure) return null;
    return message.elapsedMs !== null ? `Replied in ${duration(message.elapsedMs)}` : null;
  }
  if (!message.queued) return null;
  return aheadOfIt <= 1 ? `Queued · ${agentName} answers this after the current reply` : `Queued · ${agentName} answers this after ${aheadOfIt} replies ahead of it`;
}

// For each queued message, how many turns run before it (the turn in flight counts as one).
export function queuePositions(messages: readonly ChatMessage[]): Map<string, number> {
  const positions = new Map<string, number>();
  let ahead = 1;
  for (const message of messages) {
    if (!message.queued) continue;
    positions.set(message.id, ahead);
    ahead += 1;
  }
  return positions;
}

// The row for the agent's turn in flight.
export function turnLine(agentName: string, turn: { state: "queued" | "running"; since: string }, now: number): string {
  if (turn.state === "queued") return `Waiting for ${agentName} to pick this up`;
  const since = Date.parse(turn.since);
  return Number.isFinite(since) ? `${agentName} is replying · ${duration(now - since)}` : `${agentName} is replying`;
}

// Your messages to this chat still in the device's outbox and not yet in the chat (queued ones
// included): what the conversation draws after its messages.
export function pendingFor(entries: readonly OutboxEntry[], source: string, chatId: string, known: ReadonlySet<string>): OutboxEntry[] {
  const lane = chatLane(chatId);
  return entries.filter((entry) => entry.source === source && entry.issueId === lane && !known.has(entry.commentId ?? ""));
}

const TITLE_MAX = 80;
const DESCRIPTION_MAX = 20_000;

// Cut at the last word that fits, with "…" (a single long word is cut where it stands).
export function shortTitle(text: string): string {
  if (text.length <= TITLE_MAX) return text;
  const cut = text.slice(0, TITLE_MAX - 1);
  const space = cut.lastIndexOf(" ");
  return `${(space > TITLE_MAX / 2 ? cut.slice(0, space) : cut).trimEnd()}…`;
}

function quote(text: string): string {
  return text
    .trim()
    .split("\n")
    .map((line) => (line.trim() ? `> ${line}` : ">"))
    .join("\n");
}

// "Make this a ticket": the title from your first message (its first line, shortened), the
// description the conversation as quoted text, newest last, and the chat's agent as the assignee.
export function ticketFromChat(chat: Pick<ChatSummary, "title" | "agentId" | "agentName">, messages: readonly ChatMessage[]): { title: string; description: string; assigneeId: string } {
  const first = messages.find((message) => !message.fromAgent && message.content.trim());
  // The chat's own title once Multica has named it (a cut-off one, "…", is shorter than the first
  // message says); else the first message's first line, cut at a word.
  const named = chat.title.trim() && chat.title.trim() !== "New chat" ? chat.title.trim() : "";
  const line = (first ? titleLine(first.content) : "").replace(/\s+/g, " ");
  const title = shortTitle(named.endsWith("…") && line ? line : named || line || chat.title);
  const parts = messages
    .filter((message) => message.content.trim() || message.failure)
    .map((message) => `**${message.fromAgent ? chat.agentName : "You"}:**\n\n${quote(message.content.trim() || `(failed: ${message.failure})`)}`);
  let description = `From a chat with ${chat.agentName}:\n\n${parts.join("\n\n")}`;
  if (description.length > DESCRIPTION_MAX) description = `${description.slice(0, DESCRIPTION_MAX - 2)}\n…`;
  return { title, description, assigneeId: chat.agentId };
}

// The server's answer for a chat that doesn't exist (deleted, or another workspace's): its route
// answers 404 and the plugin passes the status on in the error.
export function chatGone(message: string): boolean {
  return /\bHTTP 404\b/.test(message);
}
