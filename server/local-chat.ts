// Chat on a local (Paseo) connection (issue #106), the pure part: a chat is a Paseo agent the plugin
// started outside any ticket, and its conversation is that agent's timeline. Read here into the
// shapes Multica's chats come in (shared/contracts.ts), so the client draws both the same way. No
// Node or Paseo imports, so it is unit-tested (local-chat.test.ts).
//
// Where a chat lives: a background agent (hidden from Paseo's default lists, tabs and notifications,
// so never on the board, in the inbox as a ticket or in Working) carrying "multica.chat" in its
// metadata, in the plugin's scratch folder ($PASEO_HOME/plugin-data/multica/chats) or, when you pick
// one at New chat, in a project's own folder (no worktree). How far it was read, whether it is
// archived and the messages waiting for a turn of their own are the plugin's (local-store.ts).
import { withoutContext } from "../shared/chat-page.ts";
import type { ChatMessage, ChatSummary } from "../shared/contracts.ts";
import type { ChatRecord, PendingMessage } from "./local-store.ts";
import type { LocalAgent, QueueItem } from "./paseo-api.ts";
import { commentId, encodeId, failureOf, finalMessage, messageCommentId, queuedCommentId, runId, turnStatus, userCommentId, type Turn } from "./paseo-model.ts";

export const CHAT_META = "multica.chat";

export interface ChatMeta {
  // The Paseo project it runs in (raw id), none for the scratch folder.
  projectId?: string;
  createdAt?: string;
  // A read mark it was created with (the harness's seed); the store's wins once it has one.
  readThrough?: string;
}

// The agent's chat metadata, or null when it isn't one of the plugin's chats.
export function chatMetaOf(agent: Pick<LocalAgent, "metadata">): ChatMeta | null {
  const raw = agent.metadata?.[CHAT_META];
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const value = raw as Record<string, unknown>;
  const text = (key: string) => (typeof value[key] === "string" && value[key] ? (value[key] as string) : undefined);
  return { ...(text("projectId") ? { projectId: text("projectId") } : {}), ...(text("createdAt") ? { createdAt: text("createdAt") } : {}), ...(text("readThrough") ? { readThrough: text("readThrough") } : {}) };
}

// A chat's agent: marked as one in its metadata, or one the store knows (a host whose agents keep no
// metadata).
export function isChatAgent(agent: Pick<LocalAgent, "id" | "metadata">, known: ReadonlySet<string>): boolean {
  return known.has(agent.id) || chatMetaOf(agent) !== null;
}

// The chat's id is its agent's (a UUID, already a record id), encoded like every other Paseo id.
export const chatIdOf = (agentId: string) => encodeId(agentId);

const TITLE_LIMIT = 30;

// Named from the first message, as Multica names its chats: on one line, cut to 29 characters and
// "…" when it is longer than 30.
export function chatTitle(text: string | undefined): string {
  // Not the context line a page adds ahead of the message (shared/chat-page.ts).
  const line = withoutContext(text ?? "").replace(/\s+/g, " ").trim();
  if (!line) return "New chat";
  return line.length > TITLE_LIMIT ? `${line.slice(0, TITLE_LIMIT - 1).trimEnd()}…` : line;
}

const PREVIEW_LENGTH = 140;

function preview(text: string): string {
  const flat = text.replace(/\s+/g, " ").trim();
  return flat.length > PREVIEW_LENGTH ? `${flat.slice(0, PREVIEW_LENGTH - 1)}…` : flat;
}

const SYSTEM_ERROR = /^\[System Error\]/;

export interface Conversation {
  messages: ChatMessage[];
  turn: { id: string; state: "queued" | "running"; since: string } | null;
}

export const STOPPED_REPLY = "Stopped before it replied.";

// The conversation: each turn's messages from you, then its answer (how long it took), its failure
// (what the agent said, if anything, and why it failed) or a note that it was stopped; the turn in
// flight; then the messages waiting for a turn of their own, in the order they will run: first the
// one in Paseo's queue, then the plugin's.
export function toConversation(agent: LocalAgent, turns: readonly Turn[], queued: readonly QueueItem[], pending: readonly PendingMessage[]): Conversation {
  const messages: ChatMessage[] = [];
  let turn: Conversation["turn"] = null;
  // Refused messages (SWE-1658): Paseo may list them in the timeline too; they say why either way.
  const refused = new Map(pending.filter((item) => item.failed).map((item) => [messageCommentId(agent.id, item.id), item.failed!]));
  turns.forEach((current, index) => {
    const prompts = current.entries.filter((entry) => entry.item.type === "user_message");
    for (const prompt of prompts) {
      const id = userCommentId(agent.id, prompt);
      messages.push({ id, fromAgent: false, content: prompt.item.text ?? "", at: prompt.timestamp, failure: refused.get(id) ?? null, elapsedMs: null, queued: false });
    }
    const status = turnStatus(current, agent, index === turns.length - 1);
    const started = Date.parse(prompts[0]?.timestamp ?? current.entries[0]!.timestamp);
    const last = current.entries.at(-1)!;
    if (status === "running" || status === "queued") {
      turn = { id: runId(agent.id, current.firstSeq), state: status, since: prompts[0]?.timestamp ?? current.entries[0]!.timestamp };
      return;
    }
    if (status === "failed") {
      const said = current.entries.filter((entry) => entry.item.type === "assistant_message" && entry.item.text?.trim() && !SYSTEM_ERROR.test(entry.item.text)).at(-1);
      messages.push({ id: `${encodeId(agent.id)}-f${current.firstSeq}`, fromAgent: true, content: said?.item.text ?? "", at: last.timestamp, failure: failureOf(current) ?? "the turn failed", elapsedMs: null, queued: false });
      return;
    }
    if (status === "cancelled") {
      messages.push({ id: `${encodeId(agent.id)}-x${current.firstSeq}`, fromAgent: true, content: STOPPED_REPLY, at: last.timestamp, failure: null, elapsedMs: null, queued: false });
      return;
    }
    const answer = finalMessage(current)!;
    const at = Date.parse(answer.timestamp);
    messages.push({ id: commentId(agent.id, answer.seqStart), fromAgent: true, content: answer.item.text ?? "", at: answer.timestamp, failure: null, elapsedMs: Number.isFinite(at) && Number.isFinite(started) ? Math.max(0, at - started) : null, queued: false });
  });
  const shown = new Set(messages.map((message) => message.id));
  for (const item of pending) {
    const id = messageCommentId(agent.id, item.id);
    if (item.failed && !shown.has(id)) messages.push({ id, fromAgent: false, content: item.text, at: item.at, failure: item.failed, elapsedMs: null, queued: false });
  }
  const waiting: ChatMessage[] = [
    ...queued.map((item) => ({ id: queuedCommentId(agent.id, item), content: item.text, at: item.enqueuedAt })),
    ...pending.filter((item) => !item.failed).map((item) => ({ id: messageCommentId(agent.id, item.id), content: item.text, at: item.at })),
  ]
    .filter((item) => !shown.has(item.id))
    .map((item) => ({ ...item, fromAgent: false, failure: null, elapsedMs: null, queued: true }));
  // Messages waiting with no turn in flight: the next one is about to go.
  if (!turn && waiting[0]) turn = { id: `${encodeId(agent.id)}-w`, state: "queued", since: waiting[0].at };
  return { messages: [...messages, ...waiting], turn };
}

export interface SummaryContext {
  agentName: string;
  // The assignee choice the agent was started from ("fake-agent/echo-1").
  agentChoice: string;
  record: ChatRecord | undefined;
  meta: ChatMeta | null;
  project: { id: string; name: string } | null;
}

// Agent messages after the read mark: the store's, else the one the chat was created with.
export function unreadCount(messages: readonly ChatMessage[], readThrough: string | undefined): number {
  return messages.filter((message) => message.fromAgent && !message.queued && (!readThrough || message.at > readThrough)).length;
}

export function toChatSummary(agent: LocalAgent, conversation: Conversation, context: SummaryContext): ChatSummary {
  const said = conversation.messages.filter((message) => !message.queued);
  const last = said.at(-1);
  const first = conversation.messages.find((message) => !message.fromAgent && message.content.trim());
  const created = context.meta?.createdAt ?? context.record?.createdAt ?? agent.createdAt;
  return {
    id: chatIdOf(agent.id),
    agentId: context.agentChoice,
    agentName: context.agentName,
    title: chatTitle(first?.content),
    archived: Boolean(context.record?.archivedAt),
    unread: unreadCount(said, context.record?.readThrough ?? context.meta?.readThrough),
    lastMessage: last ? { fromAgent: last.fromAgent, text: preview(last.content || (last.failure ? `Failed: ${last.failure}` : "")), at: last.at, failed: Boolean(last.failure) } : null,
    updatedAt: [last?.at, conversation.messages.at(-1)?.at, created].filter((time): time is string => Boolean(time)).sort().at(-1) ?? "",
    replying: conversation.turn !== null,
    projectId: context.project?.id ?? null,
    projectName: context.project?.name ?? null,
  };
}

// The read mark after reading the chat now: its newest agent message.
export function readMark(messages: readonly ChatMessage[], current: string | undefined): string | undefined {
  const newest = messages.filter((message) => message.fromAgent && !message.queued).map((message) => message.at).sort().at(-1);
  return newest && (!current || newest > current) ? newest : current;
}
