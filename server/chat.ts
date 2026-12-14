import { messageFiles, type RawAttachment } from "./attachments.ts";
// Multica's Chat (issue #100): conversations with one agent that aren't attached to a ticket. The
// `multica chat` CLI is the agent's side only, so a person's chats go through Multica's HTTP routes,
// with the token and workspace server/api.ts already uses:
//
//   GET    /api/chat/sessions                    the caller's active chats (unread count, last message)
//   POST   /api/chat/sessions                    start one with an agent
//   GET    /api/chat/sessions/<id>               one chat
//   GET    /api/chat/sessions/<id>/messages      its visible messages, oldest first
//   GET    /api/chat/sessions/<id>/pending-task  the turn in flight and the messages queued behind it
//   GET    /api/chat/pending-tasks               every turn in flight, for the list's "replying"
//   POST   /api/chat/sessions/<id>/messages      send; `submission_id` is an idempotency key
//   POST   /api/chat/sessions/<id>/read          mark read
//   PATCH  /api/chat/sessions/<id>/archive       archive or restore
//
// The types below are this plugin's own reading of those responses (Multica 0.14.1), keeping only
// the fields it uses, checked against a running Multica 0.14.1 server. The mapping is pure, so it is
// tested; the handlers at the end call the routes.
import { createHash } from "node:crypto";
import type { RpcInput, RpcOutput } from "@getpaseo/plugin";
import type { ChatMessage, ChatSummary, chatArchiveRpc, chatCreateRpc, chatReadRpc, chatRpc, chatSendRpc, chatsRpc } from "../shared/contracts.ts";
import { ApiError, ApiTimeoutError, API_TIMEOUT_MS, multicaApi, uploadFile } from "./api.ts";
import { imageOnlyBody } from "./comment-add.ts";
import { connectionKey } from "./connection.ts";
import { findDelivery, forgetStaged, readStaged, recordDelivery, rememberUpload } from "./uploads.ts";
import { runMultica } from "./cli.ts";
import { emojiAvatar } from "../shared/inbox-text.ts";
import { publish } from "./watch/hub.ts";
import { chatsChanged } from "./watch/snapshot.ts";

export interface RawChatSession {
  id: string;
  agent_id: string;
  title?: string | null;
  status?: string | null;
  unread_count?: number | null;
  has_unread?: boolean | null;
  last_message?: { content?: string | null; role?: string | null; created_at?: string | null; failure_reason?: string | null } | null;
  created_at?: string | null;
  updated_at?: string | null;
}

export interface RawChatMessage {
  attachments?: RawAttachment[] | null;
  id: string;
  role: string;
  content?: string | null;
  task_id?: string | null;
  created_at: string;
  failure_reason?: string | null;
  elapsed_ms?: number | null;
  message_kind?: string | null;
}

export interface RawPendingTask {
  task_id?: string | null;
  status?: string | null;
  created_at?: string | null;
  queued_tasks?: { task_id: string; status?: string | null; created_at: string; message_id?: string | null; content?: string | null }[] | null;
}

export interface ChatAgent {
  name: string;
  emoji?: string;
}

const PREVIEW_LENGTH = 140;

// Multica's statuses for a turn that hasn't ended. Picked up by a runtime: running; not yet: queued.
const RUNNING = new Set(["dispatched", "running", "waiting_local_directory"]);
const IN_FLIGHT = new Set(["queued", "deferred", ...RUNNING]);

// The outbox entry's id as Multica's `submission_id`, which must be a UUID: the same entry always
// gives the same one, so a retry is recognised as the send it repeats.
export function submissionId(clientId: string): string {
  const hex = createHash("sha256").update(`paseo-multica-chat:${clientId}`).digest("hex");
  // Shaped as a version 5 (name-based) UUID with the RFC 4122 variant.
  const variant = ((parseInt(hex[16]!, 16) & 0x3) | 0x8).toString(16);
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-5${hex.slice(13, 16)}-${variant}${hex.slice(17, 20)}-${hex.slice(20, 32)}`;
}

function preview(text: string): string {
  const flat = text.replace(/\s+/g, " ").trim();
  return flat.length > PREVIEW_LENGTH ? `${flat.slice(0, PREVIEW_LENGTH - 1)}…` : flat;
}

export function toChatSummary(raw: RawChatSession, agents: ReadonlyMap<string, ChatAgent>, replying: ReadonlySet<string>): ChatSummary {
  const agent = agents.get(raw.agent_id);
  const last = raw.last_message && raw.last_message.created_at ? raw.last_message : null;
  return {
    id: raw.id,
    agentId: raw.agent_id,
    agentName: agent?.name ?? "Agent",
    ...(agent?.emoji ? { agentEmoji: agent.emoji } : {}),
    // A chat whose first message hasn't been sent has no title yet; Multica names it from that message.
    title: raw.title?.trim() || "New chat",
    archived: raw.status === "archived",
    unread: Math.max(0, raw.unread_count ?? (raw.has_unread ? 1 : 0)),
    lastMessage: last ? { fromAgent: last.role === "assistant", text: preview(last.content ?? ""), at: last.created_at!, failed: Boolean(last.failure_reason) } : null,
    updatedAt: last?.created_at ?? raw.updated_at ?? raw.created_at ?? "",
    replying: replying.has(raw.id),
  };
}

// Newest activity first, as Multica lists them.
export function sortChats(chats: ChatSummary[]): ChatSummary[] {
  return [...chats].sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
}

// A failed turn's reason comes as a code ("agent_error.provider_quota_limit"); what the agent's
// runtime said, if anything, is the reply's content. The code, said in words.
const FAILURE_WORDS: Record<string, string> = {
  provider_quota_limit: "the model provider's usage limit was reached",
};

export function turnFailure(reason: string | null | undefined): string | null {
  const text = reason?.trim();
  if (!text) return null;
  if (!/^[a-z0-9_]+(\.[a-z0-9_]+)*$/.test(text)) return text;
  const code = text.split(".").at(-1)!;
  return FAILURE_WORDS[code] ?? code.replace(/_/g, " ");
}

export function toChatMessage(raw: RawChatMessage): ChatMessage {
  return {
    id: raw.id,
    fromAgent: raw.role === "assistant",
    content: raw.content ?? "",
    ...messageFiles(raw.attachments, raw.content ?? ""),
    at: raw.created_at,
    failure: turnFailure(raw.failure_reason),
    elapsedMs: typeof raw.elapsed_ms === "number" ? raw.elapsed_ms : null,
    queued: false,
  };
}

// The conversation as it reads: the visible messages, then the ones queued behind the turn in flight
// (Multica leaves those out of the messages until their turn starts), in the order they will run.
export function buildConversation(messages: RawChatMessage[], pending: RawPendingTask | null): { messages: ChatMessage[]; turn: { id: string; state: "queued" | "running"; since: string } | null } {
  const shown = messages.filter((message) => message.role === "user" || message.role === "assistant").map(toChatMessage);
  const known = new Set(shown.map((message) => message.id));
  const queued = (pending?.queued_tasks ?? [])
    .filter((task) => task.message_id && !known.has(task.message_id))
    .map((task): ChatMessage => ({ id: task.message_id!, fromAgent: false, content: task.content ?? "", at: task.created_at, failure: null, elapsedMs: null, queued: true }));
  const status = pending?.status ?? "";
  const turn = pending?.task_id && IN_FLIGHT.has(status) ? { id: pending.task_id, state: RUNNING.has(status) ? ("running" as const) : ("queued" as const), since: pending.created_at ?? "" } : null;
  return { messages: [...shown, ...queued], turn };
}

// What a send's failure says, without the route; whether it may have been sent decides the wording.
export function sendFailure(error: unknown): string {
  if (error instanceof ApiTimeoutError) return `Multica didn't answer within ${API_TIMEOUT_MS / 1000} seconds. It may have been sent; Retry won't send it twice.`;
  if (error instanceof ApiError) {
    if (error.status === 409 && /submission/i.test(error.reason ?? "")) return "Multica already has a different message under this send's id.";
    return error.reason ? `Multica refused it: ${error.reason}` : `Multica refused it (HTTP ${error.status}).`;
  }
  return (error as Error).message.replace(/^[A-Z]+ \/api\/\S+: /, "");
}

// --- The routes ---------------------------------------------------------------------------------

type Api = typeof multicaApi;
type Upload = (stagedId: string) => Promise<{ id: string; name: string; url: string }>;

async function uploadStaged(stagedId: string): Promise<{ id: string; name: string; url: string }> {
  const connection = connectionKey();
  const { meta, bytes } = await readStaged(stagedId);
  const known = meta.uploaded?.[connection];
  const url = (id: string) => `/api/attachments/${id}/download`;
  if (known) return { id: known, name: meta.name, url: url(known) };
  const record = await uploadFile(bytes, meta.name, meta.contentType);
  await rememberUpload(stagedId, connection, record.id);
  return { id: record.id, name: meta.name, url: record.markdown_url || url(record.id) };
}

const sessionPath = (chatId: string) => `/api/chat/sessions/${encodeURIComponent(chatId)}`;

async function loadAgents(): Promise<Map<string, ChatAgent>> {
  const list = ((await runMultica(["agent", "list"])) ?? []) as { id: string; name: string; avatar_url?: string | null }[];
  return new Map(list.map((agent) => [agent.id, { name: agent.name, ...(emojiAvatar(agent.avatar_url) ? { emoji: emojiAvatar(agent.avatar_url)! } : {}) }]));
}

// The chats whose agent has a turn in flight. Best effort: without it the list only loses the mark.
async function loadReplying(api: Api): Promise<Set<string>> {
  try {
    const body = (await api("GET", "/api/chat/pending-tasks")) as { tasks?: { chat_session_id?: string; status?: string }[] } | null;
    return new Set((body?.tasks ?? []).filter((task) => task.chat_session_id && IN_FLIGHT.has(task.status ?? "queued")).map((task) => task.chat_session_id!));
  } catch {
    return new Set();
  }
}

export async function listChats({ archived }: RpcInput<typeof chatsRpc>, api: Api = multicaApi): Promise<RpcOutput<typeof chatsRpc>> {
  const [sessions, agents, replying] = await Promise.all([
    api("GET", archived ? "/api/chat/sessions?status=all" : "/api/chat/sessions") as Promise<RawChatSession[] | null>,
    loadAgents(),
    loadReplying(api),
  ]);
  const chats = (sessions ?? []).map((raw) => toChatSummary(raw, agents, replying)).filter((chat) => chat.archived === Boolean(archived));
  return { supported: true, reason: null, chats: sortChats(chats) };
}

export async function getChat({ chatId }: RpcInput<typeof chatRpc>, api: Api = multicaApi): Promise<RpcOutput<typeof chatRpc>> {
  const path = sessionPath(chatId);
  const [session, messages, pending, agents, list] = await Promise.all([
    api("GET", path) as Promise<RawChatSession>,
    api("GET", `${path}/messages`) as Promise<RawChatMessage[] | null>,
    api("GET", `${path}/pending-task`) as Promise<RawPendingTask | null>,
    loadAgents(),
    // The single chat has the list row's fields, but Multica only fills in the unread count and last
    // message on the list (the single chat says 0 and null), so they come from there.
    (api("GET", "/api/chat/sessions?status=all") as Promise<RawChatSession[] | null>).catch(() => null),
  ]);
  const conversation = buildConversation(messages ?? [], pending);
  const row = list?.find((item) => item.id === chatId);
  const merged = row ? { ...session, unread_count: row.unread_count, has_unread: row.has_unread, last_message: row.last_message } : session;
  const chat = toChatSummary(merged, agents, new Set(conversation.turn ? [chatId] : []));
  return { chat, ...conversation };
}

export async function createChat({ agentId }: RpcInput<typeof chatCreateRpc>, api: Api = multicaApi): Promise<RpcOutput<typeof chatCreateRpc>> {
  const [created, agents] = await Promise.all([api("POST", "/api/chat/sessions", { agent_id: agentId, title: "" }) as Promise<RawChatSession>, loadAgents()]);
  chatsChanged();
  publish(["chats"]);
  return toChatSummary(created, agents, new Set());
}

// The ids of the messages the chat holds now, queued ones included (to tell a replayed send).
async function knownMessageIds(chatId: string, api: Api): Promise<Set<string> | null> {
  try {
    const path = sessionPath(chatId);
    const [messages, pending] = await Promise.all([api("GET", `${path}/messages`) as Promise<RawChatMessage[] | null>, api("GET", `${path}/pending-task`) as Promise<RawPendingTask | null>]);
    return new Set([...(messages ?? []).map((message) => message.id), ...(pending?.queued_tasks ?? []).flatMap((task) => (task.message_id ? [task.message_id] : []))]);
  } catch {
    return null;
  }
}

// Exactly once: the outbox entry's id goes to Multica as `submission_id`, so a send repeated after
// an unknown outcome (a timeout, a dropped connection, an app reload mid-send) returns the message
// the first attempt posted instead of posting another. On such a retry the chat is read first, only
// to say whether the message was already there (`replayed`).
export async function sendChat({ chatId, content, clientId, retry, files }: RpcInput<typeof chatSendRpc>, api: Api = multicaApi, upload: Upload = uploadStaged): Promise<RpcOutput<typeof chatSendRpc>> {
  if (!content.trim() && !files?.length) throw new Error("A message needs some text.");
  // An entry with images that already went through (its answer lost): the same message, before
  // anything reads the staged copies the first attempt removed.
  const done = await findDelivery(`chat:${chatId}`, clientId);
  if (done) return { id: done, queued: false, replayed: true };
  const before = retry ? await knownMessageIds(chatId, api) : null;
  // Images (SWE-1658) go to the upload route first; each staged file remembers its Multica id, so a
  // retry attaches the same upload rather than a second copy.
  const uploaded = files?.length ? await Promise.all(files.map((id) => upload(id))) : [];
  const text = content.trim() ? content : imageOnlyBody(uploaded.map((file) => ({ name: file.name, url: file.url })));
  let sent: { message_id: string; queued?: boolean };
  try {
    sent = (await api("POST", `${sessionPath(chatId)}/messages`, { content: text, submission_id: submissionId(clientId), ...(uploaded.length ? { attachment_ids: uploaded.map((file) => file.id) } : {}) })) as { message_id: string; queued?: boolean };
  } catch (error) {
    throw new Error(sendFailure(error));
  }
  if (!sent?.message_id) throw new Error("Multica's answer had no message id.");
  if (files?.length) {
    await recordDelivery(`chat:${chatId}`, clientId, sent.message_id);
    await forgetStaged(files).catch(() => {});
  }
  chatsChanged();
  publish(["chats", `chat:${chatId}`]);
  return { id: sent.message_id, queued: Boolean(sent.queued), ...(before ? { replayed: before.has(sent.message_id) } : {}) };
}

export async function markChatRead({ chatId }: RpcInput<typeof chatReadRpc>, api: Api = multicaApi): Promise<RpcOutput<typeof chatReadRpc>> {
  await api("POST", `${sessionPath(chatId)}/read`);
  chatsChanged();
  publish(["chats"]);
  return { ok: true };
}

export async function archiveChat({ chatId, archived }: RpcInput<typeof chatArchiveRpc>, api: Api = multicaApi): Promise<RpcOutput<typeof chatArchiveRpc>> {
  await api("PATCH", `${sessionPath(chatId)}/archive`, { archived });
  chatsChanged();
  publish(["chats", `chat:${chatId}`]);
  return { ok: true };
}
