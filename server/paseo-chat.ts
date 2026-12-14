// Chat on a local (Paseo) connection (issue #106): the handlers behind the chat RPCs, and the
// per-chat queue that gives each message a turn of its own. The mapping is local-chat.ts.
//
// A chat is a background Paseo agent the plugin starts with "multica.chat" in its metadata (Paseo's
// default lists leave background agents out, so it is never a ticket, an inbox ticket row or
// Working). It runs in one shared scratch folder under the plugin's data, $PASEO_HOME/plugin-data/
// multica/chats, unless you pick a project at New chat, when it runs in the project's own folder
// (no worktree). Paseo makes one background workspace (and project) for the scratch folder, which
// its sidebar doesn't show and the plugin leaves off the board and the project lists.
//
// Sending, exactly once and one turn per message: a message goes into the chat's list of waiting
// messages in the plugin's store (local-store.ts) under the outbox entry's key, then the queue below
// hands the first waiting one to Paseo with that key as its messageId and activeTurnBehavior
// "queue" (Paseo keeps one message per id, so a repeat never posts twice). Paseo folds several
// queued messages into one turn, so the plugin keeps at most one in Paseo's queue and gives it the
// next only when that one has gone in: each message is answered on its own, in order, as on
// Multica. The queue moves on when a turn ends (Paseo's agent.turn.after hook), on the live
// updates' looks, and whenever the chat is sent to or read.
import { createHash } from "node:crypto";
import { mkdir } from "node:fs/promises";
import { join } from "node:path";
import type { RpcInput, RpcOutput } from "@getpaseo/plugin";
import { chatInboxId, type ChatSummary, type InboxListEntry, type PermissionRequestView, type ChatQueuedOutcome, type chatArchiveRpc, type chatCreateRpc, type chatQueuedRpc, type chatReadRpc, type chatRpc, type chatSendRpc, type chatsRpc, type chatStopRpc } from "../shared/contracts.ts";
import { NotSupportedError } from "./backend.ts";
import { COMMENT_LIMIT, idempotencyKey } from "./comment-add.ts";
import { chatIdOf, chatMetaOf, CHAT_META, isChatAgent, readMark, toChatSummary, toConversation, type Conversation } from "./local-chat.ts";
import { isRead, permissionEvent, permissionText, type InboxMark } from "./local-inbox.ts";
import { dataDir, readStore, updateStore, type ChatRecord, type StoreData } from "./local-store.ts";
import { stopAgent, stopSupport } from "./local-stop.ts";
import { chatSupport, queueOf, type AgentHandle, type LocalAgent, type LocalPaseo, type LocalProject, type QueueItem, type TimelineEntry } from "./paseo-api.ts";
import { assigneeIdOf, canSteer, encodeId, MESSAGE_PREFIX, messageCommentId, providerName, queuedCommentId, splitTurns, userCommentId, type Turn } from "./paseo-model.ts";
import { publish } from "./watch/hub.ts";
import { TOPICS } from "./watch/diff.ts";

export const CHATS_FOLDER = "chats";
export const chatFolder = (env: NodeJS.ProcessEnv = process.env) => join(dataDir(env), CHATS_FOLDER);

const PAGE = 200;

export const chatTopics = (agentId: string) => ["chats", `chat:${chatIdOf(agentId)}`];

// Every agent on the host, background ones included (Paseo leaves them out unless asked).
export async function listAllAgents(paseo: LocalPaseo): Promise<LocalAgent[]> {
  const all: LocalAgent[] = [];
  let cursor: string | undefined;
  for (let page = 0; page < 50; page++) {
    const result = await paseo.agents.list({ includeBackground: true, page: { limit: PAGE, ...(cursor ? { cursor } : {}) } });
    all.push(...result.entries.map((entry) => entry.agent));
    if (!result.pageInfo?.hasMore || !result.pageInfo.nextCursor) break;
    cursor = result.pageInfo.nextCursor;
  }
  return all;
}

// The chats' agents (not archived in Paseo), by the store's records and their metadata.
export function chatAgents(agents: readonly LocalAgent[], store: Pick<StoreData, "chats">): LocalAgent[] {
  const known = new Set(store.chats.map((chat) => chat.agentId));
  return agents.filter((agent) => !agent.archivedAt && isChatAgent(agent, known));
}

const isBusy = (agent: Pick<LocalAgent, "status" | "activeTurn" | "pendingPermissions">) => agent.status === "running" || agent.status === "initializing" || Boolean(agent.activeTurn) || (agent.pendingPermissions?.length ?? 0) > 0;

// ---- The queue: one message in Paseo's queue at a time ----

const pumps = new Map<string, Promise<void>>();

// Hands the chat's waiting messages to its agent, the next only once the one before has gone in.
// One run per chat at a time; a call while one runs follows it. Rejects with why a send failed.
export function pumpChat(paseo: LocalPaseo, agentId: string): Promise<void> {
  const before = pumps.get(agentId) ?? Promise.resolve();
  const run = before.catch(() => {}).then(() => drain(paseo, agentId));
  pumps.set(agentId, run);
  void run.catch(() => {}).finally(() => {
    if (pumps.get(agentId) === run) pumps.delete(agentId);
  });
  return run;
}

// Runs `work` in the chat's queue's turn: the queue above and the actions on a queued message
// (chatQueued) never overlap, so a message can't be handed to Paseo while it is being changed.
function inQueueTurn<T>(agentId: string, work: () => Promise<T>): Promise<T> {
  const before = pumps.get(agentId) ?? Promise.resolve();
  const run = before.catch(() => {}).then(work);
  const marker = run.then(() => {}, () => {});
  pumps.set(agentId, marker);
  void marker.finally(() => {
    if (pumps.get(agentId) === marker) pumps.delete(agentId);
  });
  return run;
}

// The key a message edited in Paseo's queue goes on with: the same edit of the same message always
// gives the same one, and it keeps the plugin's prefix, so the chat still knows it as yours.
export function editedKey(messageId: string, content: string): string {
  return `${MESSAGE_PREFIX}e${createHash("sha256").update(`${messageId}\n${content}`).digest("hex").slice(0, 24)}`;
}

// Resolves once no chat's queue is moving (tests).
export async function chatQueuesIdle(): Promise<void> {
  while (pumps.size) await Promise.all([...pumps.values()].map((run) => run.catch(() => {})));
}

// Every chat with waiting messages (the live updates' looks, after a turn ends anywhere).
export async function pumpWaiting(paseo: LocalPaseo): Promise<void> {
  const store = await readStore().catch(() => null);
  for (const chat of store?.chats ?? []) {
    if (chat.pending.length && !pumps.has(chat.agentId)) void pumpChat(paseo, chat.agentId).catch((error: Error) => console.error(`[multica] chat send failed: ${error.message}`));
  }
}

async function delivered(handle: AgentHandle, messageId: string, queued: readonly QueueItem[]): Promise<boolean> {
  if (queued.some((item) => item.id === messageId)) return true;
  const page = await handle.timeline.refetch({ direction: "tail", limit: PAGE }).catch(() => null);
  return Boolean(page?.entries.some((entry) => entry.item.type === "user_message" && entry.item.messageId === messageId));
}

async function agentNow(paseo: LocalPaseo, handle: AgentHandle, agentId: string): Promise<LocalAgent | null> {
  if (typeof handle.refresh === "function") {
    const fresh = await handle.refresh().catch(() => null);
    if (fresh?.agent) return fresh.agent;
  }
  return (await listAllAgents(paseo)).find((agent) => agent.id === agentId) ?? null;
}

async function drop(agentId: string, messageId: string): Promise<void> {
  await updateStore((data) => {
    const chat = data.chats.find((item) => item.agentId === agentId);
    if (chat) chat.pending = chat.pending.filter((item) => item.id !== messageId);
  });
}

async function updatePending(agentId: string, change: (pending: StoreData["chats"][number]["pending"]) => StoreData["chats"][number]["pending"]): Promise<void> {
  await updateStore((data) => {
    const chat = data.chats.find((item) => item.agentId === agentId);
    if (chat) chat.pending = change(chat.pending);
  });
}

async function drain(paseo: LocalPaseo, agentId: string): Promise<void> {
  for (let step = 0; step < 50; step++) {
    const record = (await readStore()).chats.find((chat) => chat.agentId === agentId);
    const next = record?.pending[0];
    if (!next) return;
    const handle = paseo.agents.ref(agentId);
    if (typeof handle.send !== "function") throw new Error("This host's Paseo doesn't let plugins send to agents");
    const queue = queueOf(handle);
    const waiting = queue ? await queue.list().catch(() => ({ held: false, items: [] as QueueItem[] })) : null;
    // Already with Paseo (an earlier attempt got through): it waits there or has gone in.
    if (await delivered(handle, next.id, waiting?.items ?? [])) {
      await drop(agentId, next.id);
      continue;
    }
    // One at a time in Paseo's queue, or it would fold them into one turn.
    if (waiting && waiting.items.length > 0) return;
    if (!waiting) {
      // No queue on this Paseo: sending now would interrupt the running turn.
      const agent = await agentNow(paseo, handle, agentId);
      if (!agent || isBusy(agent)) return;
      await handle.send(next.text, { messageId: next.id });
    } else await handle.send(next.text, { messageId: next.id, activeTurnBehavior: "queue" });
    // Each change to the store is a look for the live updates (local-live.ts), which tell the chat.
    await drop(agentId, next.id);
  }
}

// ---- The handlers ----

export interface ChatContext {
  paseo: LocalPaseo;
  // The agent's timeline (cached while it doesn't change), and forgetting that copy.
  timeline(agent: LocalAgent): Promise<TimelineEntry[]>;
  forget(agentId: string): void;
  queuedOf(agent: LocalAgent): Promise<QueueItem[]>;
  // "provider/model" for an assignee choice, refused when that provider isn't available.
  agentConfig(choice: string): Promise<string>;
  providerLabels(): Promise<Map<string, string>>;
  projects(): Promise<LocalProject[]>;
}

interface ChatState {
  agents: LocalAgent[];
  store: StoreData;
  labels: Map<string, string>;
  projects: LocalProject[];
}

export interface ChatView {
  agent: LocalAgent;
  record: ChatRecord | undefined;
  conversation: Conversation;
  summary: ChatSummary;
}

export const NO_SUCH_CHAT = "That chat isn't on this host any more (HTTP 404)";

export function localChats(context: ChatContext) {
  const { paseo } = context;

  async function state(): Promise<ChatState> {
    const [agents, store, labels, projects] = await Promise.all([listAllAgents(paseo), readStore(), context.providerLabels(), context.projects().catch(() => [] as LocalProject[])]);
    return { agents: chatAgents(agents, store), store, labels, projects };
  }

  const turnsOf = (agent: LocalAgent): Promise<Turn[]> => context.timeline(agent).then(splitTurns, () => []);

  async function view(current: ChatState, agent: LocalAgent): Promise<ChatView> {
    const record = current.store.chats.find((chat) => chat.agentId === agent.id);
    const [turns, queued] = await Promise.all([turnsOf(agent), context.queuedOf(agent)]);
    const conversation = toConversation(agent, turns, queued, record?.pending ?? []);
    const meta = chatMetaOf(agent);
    const project = meta?.projectId ? current.projects.find((item) => item.projectId === meta.projectId) : undefined;
    const summary = toChatSummary(agent, conversation, {
      agentName: providerName(agent.provider, current.labels),
      agentChoice: assigneeIdOf(agent),
      record,
      meta,
      project: project ? { id: encodeId(project.projectId), name: project.projectDisplayName } : meta?.projectId ? { id: encodeId(meta.projectId), name: "" } : null,
    });
    return { agent, record, conversation, summary };
  }

  function find(current: ChatState, chatId: string): LocalAgent {
    const agent = current.agents.find((item) => chatIdOf(item.id) === chatId);
    if (!agent) throw new Error(NO_SUCH_CHAT);
    return agent;
  }

  // An older Paseo: the client shows its "not supported" state, as for any write it lacks.
  function supported(): void {
    const support = chatSupport(paseo);
    if (!support.ok) throw new NotSupportedError(support.reason);
  }

  function permissionsOf(current: ChatState, agent: LocalAgent): PermissionRequestView[] {
    const name = providerName(agent.provider, current.labels);
    return (agent.pendingPermissions ?? []).map((request) => ({ agentId: encodeId(agent.id), agentName: name, requestId: request.id, title: permissionText(request), description: request.description?.trim() || null, at: agent.attentionTimestamp ?? null }));
  }

  const methods = {
    async chats({ archived }: RpcInput<typeof chatsRpc>): Promise<RpcOutput<typeof chatsRpc>> {
      const support = chatSupport(paseo);
      if (!support.ok) return { supported: false, reason: support.reason, chats: [] };
      const current = await state();
      // A message left waiting (a restart, a turn that ended unseen) goes on now.
      void pumpWaiting(paseo);
      const views = await Promise.all(current.agents.map((agent) => view(current, agent)));
      const chats = views.map((item) => item.summary).filter((chat) => chat.archived === Boolean(archived));
      return { supported: true, reason: null, chats: chats.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt)) };
    },

    async chat({ chatId }: RpcInput<typeof chatRpc>): Promise<RpcOutput<typeof chatRpc>> {
      supported();
      const current = await state();
      const agent = find(current, chatId);
      const shown = await view(current, agent);
      if (shown.record?.pending.length) void pumpChat(paseo, agent.id).catch(() => {});
      const handle = paseo.agents.ref(agent.id);
      const steer = shown.conversation.turn?.state === "running" && canSteer(agent) && typeof handle.send === "function";
      return { chat: shown.summary, messages: shown.conversation.messages, turn: shown.conversation.turn, stop: stopSupport(handle), permissions: permissionsOf(current, agent), queue: { steer } };
    },

    // A background agent in the scratch folder (or the project's), with no prompt yet: it answers
    // the first message. Read up to now, so it starts with nothing unread.
    async chatCreate({ agentId: choice, projectId }: RpcInput<typeof chatCreateRpc>): Promise<RpcOutput<typeof chatCreateRpc>> {
      supported();
      const config = await context.agentConfig(choice);
      let project: LocalProject | null = null;
      if (projectId) {
        project = (await context.projects()).find((item) => encodeId(item.projectId) === projectId) ?? null;
        if (!project) throw new Error("That project isn't on this host any more");
      }
      const cwd = project?.projectRootPath ?? chatFolder();
      if (!project) await mkdir(cwd, { recursive: true });
      const createdAt = new Date().toISOString();
      const meta = { createdAt, ...(project ? { projectId: project.projectId } : {}) };
      let created: { id: string };
      try {
        created = await paseo.agents.create!({ config: { provider: config }, cwd, background: true, title: "Chat", metadata: { [CHAT_META]: meta } });
      } catch (error) {
        throw new Error(`Paseo didn't start the agent: ${(error as Error).message}`);
      }
      await updateStore((data) => {
        data.chats = [...data.chats.filter((chat) => chat.agentId !== created.id), { agentId: created.id, createdAt, readThrough: createdAt, pending: [] }];
      });
      publish(["chats"]);
      const current = await state();
      const agent = current.agents.find((item) => item.id === created.id);
      if (agent) return (await view(current, agent)).summary;
      // Not listed yet: what it will say once it is.
      const labels = current.labels;
      return { id: chatIdOf(created.id), agentId: choice, agentName: providerName(config, labels), title: "New chat", archived: false, unread: 0, lastMessage: null, updatedAt: createdAt, replying: false, projectId: project ? encodeId(project.projectId) : null, projectName: project?.projectDisplayName ?? null };
    },

    // Exactly once: the outbox entry's key is the message's id, in the store's waiting list and as
    // Paseo's messageId. A repeat finds it waiting or already with Paseo and sends nothing.
    async chatSend({ chatId, content, clientId, retry }: RpcInput<typeof chatSendRpc>): Promise<RpcOutput<typeof chatSendRpc>> {
      if (!content.trim()) throw new Error("A message needs some text.");
      if (content.length > COMMENT_LIMIT) throw new Error(`A message holds at most ${COMMENT_LIMIT.toLocaleString("en-US")} characters; this one has ${content.length.toLocaleString("en-US")}.`);
      supported();
      const current = await state();
      const agent = find(current, chatId);
      const record = current.store.chats.find((chat) => chat.agentId === agent.id);
      if (record?.archivedAt) throw new Error("This chat is archived; restore it to send");
      const key = idempotencyKey(clientId);
      const handle = paseo.agents.ref(agent.id);
      const queue = queueOf(handle);
      const inQueue = queue ? ((await queue.list().catch(() => null))?.items ?? []) : [];
      const replayed = Boolean(record?.pending.some((item) => item.id === key)) || (retry ? await delivered(handle, key, inQueue) : false);
      if (!replayed) {
        await updateStore((data) => {
          let chat = data.chats.find((item) => item.agentId === agent.id);
          if (!chat) data.chats.push((chat = { agentId: agent.id, createdAt: chatMetaOf(agent)?.createdAt ?? agent.createdAt, pending: [] }));
          if (!chat.pending.some((item) => item.id === key)) chat.pending.push({ id: key, text: content, at: new Date().toISOString() });
        });
      }
      try {
        await pumpChat(paseo, agent.id);
      } catch (error) {
        // Not taken: the outbox keeps it (Retry sends it under the same key), so the store lets go.
        const after = (await readStore()).chats.find((chat) => chat.agentId === agent.id);
        if (after?.pending.some((item) => item.id === key)) await drop(agent.id, key);
        throw new Error(`Paseo didn't take the message: ${(error as Error).message}`);
      }
      context.forget(agent.id);
      publish(chatTopics(agent.id));
      const stillWaiting = (await readStore()).chats.find((chat) => chat.agentId === agent.id)?.pending.some((item) => item.id === key) ?? false;
      const queuedNow = stillWaiting || (queue ? ((await queue.list().catch(() => null))?.items ?? []).some((item) => item.id === key) : false);
      return { id: messageCommentId(agent.id, key), queued: queuedNow, ...(retry ? { replayed } : {}) };
    },

    async chatRead({ chatId }: RpcInput<typeof chatReadRpc>): Promise<RpcOutput<typeof chatReadRpc>> {
      supported();
      const current = await state();
      const agent = find(current, chatId);
      const shown = await view(current, agent);
      const mark = readMark(shown.conversation.messages, shown.record?.readThrough ?? chatMetaOf(agent)?.readThrough);
      await updateStore((data) => {
        let chat = data.chats.find((item) => item.agentId === agent.id);
        if (!chat) data.chats.push((chat = { agentId: agent.id, createdAt: chatMetaOf(agent)?.createdAt ?? agent.createdAt, pending: [] }));
        if (mark) chat.readThrough = mark;
      });
      publish(["chats"]);
      return { ok: true };
    },

    // Kept in the store (the agent stays as it is), so Restore brings the chat back as it was.
    async chatArchive({ chatId, archived }: RpcInput<typeof chatArchiveRpc>): Promise<RpcOutput<typeof chatArchiveRpc>> {
      supported();
      const current = await state();
      const agent = find(current, chatId);
      await updateStore((data) => {
        let chat = data.chats.find((item) => item.agentId === agent.id);
        if (!chat) data.chats.push((chat = { agentId: agent.id, createdAt: chatMetaOf(agent)?.createdAt ?? agent.createdAt, pending: [] }));
        if (archived) chat.archivedAt = new Date().toISOString();
        else delete chat.archivedAt;
      });
      publish(chatTopics(agent.id));
      return { ok: true };
    },

    // Ends the turn in flight the way a ticket's Stop does (local-stop.ts); messages waiting behind
    // it go on, each in a turn of its own.
    async chatStop({ chatId }: RpcInput<typeof chatStopRpc>): Promise<RpcOutput<typeof chatStopRpc>> {
      supported();
      const current = await state();
      const agent = find(current, chatId);
      if (!isBusy(agent)) throw new Error(`${providerName(agent.provider, current.labels)} isn't replying now`);
      const handle = paseo.agents.ref(agent.id);
      await stopAgent(handle, agent.id);
      // Paseo holds its queue after a stop; the message in it goes on as its own turn.
      const queue = queueOf(handle);
      if (queue) {
        const waiting = await queue.list().catch(() => ({ held: false, items: [] as QueueItem[] }));
        if (waiting.held && waiting.items[0]) await queue.promote(waiting.items[0].id, "steer").catch(() => {});
      }
      context.forget(agent.id);
      void pumpChat(paseo, agent.id).catch(() => {});
      publish([...chatTopics(agent.id), TOPICS.inbox]);
      return { ok: true };
    },

    // Edit, the up arrow and Cancel on a message of yours still waiting (multica.chat.queued). It
    // waits in one of two places: first in Paseo's queue (the one the queue above handed over), or
    // in the plugin's list behind it. Paseo's queue withdraws and promotes ("steer": into the turn
    // in flight, as Paseo's own Send now does when the agent can be steered); the plugin's list is
    // changed in place. Either way the message keeps its place, and the check that it still waits
    // and the change happen in the queue's turn, so the queue can't hand it over meanwhile.
    async chatQueued({ chatId, messageId, action, content }: RpcInput<typeof chatQueuedRpc>): Promise<RpcOutput<typeof chatQueuedRpc>> {
      supported();
      if (action === "replace") {
        if (!content?.trim()) throw new Error("A message needs some text.");
        if (content.length > COMMENT_LIMIT) throw new Error(`A message holds at most ${COMMENT_LIMIT.toLocaleString("en-US")} characters; this one has ${content.length.toLocaleString("en-US")}.`);
      }
      const current = await state();
      const agent = find(current, chatId);
      const agentName = providerName(agent.provider, current.labels);
      const handle = paseo.agents.ref(agent.id);
      const answer = (outcome: ChatQueuedOutcome, rest: { messageId?: string | null; content?: string | null } = {}) => ({ outcome, agentName, messageId: rest.messageId === undefined ? messageId : rest.messageId, content: rest.content ?? null });
      const result = await inQueueTurn(agent.id, async () => {
        const record = (await readStore()).chats.find((chat) => chat.agentId === agent.id);
        const index = record?.pending.findIndex((item) => messageCommentId(agent.id, item.id) === messageId) ?? -1;
        const listed = index >= 0 ? record!.pending[index]! : null;
        const queue = queueOf(handle);
        const inPaseo = !listed && queue ? (await queue.list().catch(() => null))?.items.find((item) => queuedCommentId(agent.id, item) === messageId) : undefined;
        if (!listed && !inPaseo) {
          // Not waiting any more: gone in (or taken back elsewhere). Nothing changes.
          const page = await handle.timeline.refetch({ direction: "tail", limit: PAGE }).catch(() => null);
          const went = Boolean(page?.entries.some((entry) => entry.item.type === "user_message" && userCommentId(agent.id, entry) === messageId));
          return answer(went ? "started" : "gone", went ? {} : { messageId: null });
        }

        if (action === "steer") {
          const fresh = await agentNow(paseo, handle, agent.id);
          if (!fresh || fresh.status !== "running") return answer("ended");
          if (!canSteer(fresh) || typeof handle.send !== "function") return answer("unsupported");
          if (inPaseo) {
            const promoted = (await queue!.promote(inPaseo.id, "steer")) as { promoted?: boolean } | null | undefined;
            return answer(promoted && promoted.promoted === false ? "started" : "steered");
          }
          await updatePending(agent.id, (pending) => pending.filter((item) => item.id !== listed!.id));
          try {
            await handle.send(listed!.text, { messageId: listed!.id, activeTurnBehavior: "steer" });
          } catch (error) {
            // Back where it was: it still waits.
            await updatePending(agent.id, (pending) => (pending.some((item) => item.id === listed!.id) ? pending : [...pending.slice(0, index), listed!, ...pending.slice(index)]));
            throw new Error(`Paseo didn't take it, so it stays queued: ${(error as Error).message}`);
          }
          return answer("steered");
        }

        if (action === "withdraw") {
          if (inPaseo) {
            const withdrawn = (await queue!.withdraw(inPaseo.id)) as { withdrawn?: boolean } | null | undefined;
            if (withdrawn && withdrawn.withdrawn === false) return answer("started");
            return answer("withdrawn", { messageId: null, content: inPaseo.text });
          }
          await updatePending(agent.id, (pending) => pending.filter((item) => item.id !== listed!.id));
          return answer("withdrawn", { messageId: null, content: listed!.text });
        }

        // Edit: in place in the plugin's list. From Paseo's queue, where it is first in line, it is
        // taken back and put first in the list under a new key, so the queue hands it over next.
        if (listed) {
          await updatePending(agent.id, (pending) => pending.map((item) => (item.id === listed.id ? { ...item, text: content! } : item)));
          return answer("edited");
        }
        const withdrawn = (await queue!.withdraw(inPaseo!.id)) as { withdrawn?: boolean } | null | undefined;
        if (withdrawn && withdrawn.withdrawn === false) return answer("started");
        const key = editedKey(inPaseo!.id, content!);
        await updatePending(agent.id, (pending) => [{ id: key, text: content!, at: inPaseo!.enqueuedAt }, ...pending.filter((item) => item.id !== key)]);
        return answer("edited", { messageId: messageCommentId(agent.id, key) });
      });
      context.forget(agent.id);
      publish(chatTopics(agent.id));
      void pumpChat(paseo, agent.id).catch((error: Error) => console.error(`[multica] chat send failed: ${error.message}`));
      return result;
    },
  };

  return {
    ...methods,

    // The inbox rows of chats whose agent waits for a permission, as the inbox draws a ticket's.
    async inboxRows(marks: Record<string, InboxMark>): Promise<{ key: string; eventId: string; entry: InboxListEntry }[]> {
      if (!chatSupport(paseo).ok) return [];
      const current = await state().catch(() => null);
      if (!current) return [];
      const asking = current.agents.filter((agent) => agent.pendingPermissions?.length);
      return Promise.all(
        asking.map(async (agent) => {
          const shown = await view(current, agent);
          const name = shown.summary.agentName;
          const event = permissionEvent(agent.id, name, agent.pendingPermissions![0]!, agent.attentionTimestamp ?? agent.updatedAt);
          const key = chatInboxId(shown.summary.id);
          return {
            key,
            eventId: event.id,
            entry: {
              issueId: key,
              identifier: "Chat",
              title: shown.summary.title,
              notificationId: event.id,
              commentId: null,
              at: event.at,
              read: isRead(event.id, marks[key]),
              kind: event.kind,
              preview: event.preview,
              end: event.detail,
              otherUnread: [],
              actor: { name, kind: "agent" as const, emoji: null },
              status: null,
              activity: { state: "waiting" as const, agentId: agent.provider, agentName: name },
              chatId: shown.summary.id,
            },
          };
        }),
      );
    },

    // Answers a permission a chat's agent asks (from the chat, or its inbox row).
    async respond(chatId: string, agentId: string, requestId: string, allow: boolean): Promise<string> {
      const current = await state();
      const agent = find(current, chatId);
      if (encodeId(agent.id) !== agentId) throw new Error("That agent isn't this chat's");
      const handle = paseo.agents.ref(agent.id);
      if (typeof handle.respondToPermission !== "function") throw new Error("This host's Paseo doesn't let plugins answer permissions; open the agent in Paseo");
      await handle.respondToPermission({ requestId, response: allow ? { behavior: "allow" } : { behavior: "deny", message: "Denied from the chat" } });
      context.forget(agent.id);
      publish([...chatTopics(agent.id), TOPICS.inbox]);
      return agent.id;
    },
  };
}
