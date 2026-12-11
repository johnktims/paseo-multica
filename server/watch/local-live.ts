// Live updates for a local (Paseo) connection, while someone watches: name the tickets whose
// fields or agents changed, and the inbox when any agent did. On a Paseo whose SDK streams agent
// and workspace changes (0.20+, see liveFeed()), each change is looked at within a moment, with a
// slow poll behind it in case a stream event is missed; otherwise the host is read every few
// seconds. Local reads, so a look costs little. Phone push doesn't need this: it comes from Paseo's
// lifecycle hooks (local-push.ts).
import { nextSnoozeEnd } from "../local-inbox.ts";
import { isChatAgent } from "../local-chat.ts";
import { onStoreChange, readStore, type StoreData } from "../local-store.ts";
import { liveFeed, type LocalPaseo } from "../paseo-api.ts";
import { listAll } from "../paseo-backend.ts";
import { chatTopics, listAllAgents, pumpWaiting } from "../paseo-chat.ts";
import { encodeId, TICKET_META } from "../paseo-model.ts";
import { issueTopic, TOPICS } from "./diff.ts";

export const LOCAL_POLL_MS = 5_000;
// With the streams, the poll is only a fallback.
export const LOCAL_FALLBACK_POLL_MS = 30_000;
// Changes come in bursts (an agent's status, its timeline, the workspace's status): one look after
// the burst settles.
export const LOCAL_SETTLE_MS = 120;

// One line per ticket: what the board, the ticket page and the inbox show of it; and one per chat
// (issue #106, keyed "chat:<id>"): its agent's state, which moves with every message and reply.
export async function localFingerprints(paseo: LocalPaseo, store?: Pick<StoreData, "chats"> | null): Promise<Map<string, string>> {
  // Paseo pages lists at 200 at most. Background agents too: a chat's agent is one.
  const [workspaces, agents] = await Promise.all([listAll((options) => paseo.workspaces.list(options)), listAllAgents(paseo)]);
  const chats = new Set((store?.chats ?? []).map((chat) => chat.agentId));
  const lines = new Map<string, string>();
  // A ticket that started as a draft is also watched under the draft's id (a page opened on it).
  const aliases = new Map<string, string>();
  for (const workspace of workspaces) {
    const draftId = (workspace.metadata?.[TICKET_META] as { draftId?: unknown } | undefined)?.draftId;
    if (typeof draftId === "string") aliases.set(encodeId(workspace.id), encodeId(draftId));
    lines.set(encodeId(workspace.id), JSON.stringify([workspace.title ?? workspace.name, workspace.status, workspace.labels ?? [], workspace.metadata?.[TICKET_META] ?? null, workspace.pinnedAt ?? null, workspace.githubRuntime?.pullRequest ?? null]));
  }
  for (const agent of agents) {
    if (isChatAgent(agent, chats)) {
      const pending = store?.chats.find((chat) => chat.agentId === agent.id)?.pending.map((item) => item.id).join(",") ?? "";
      const waiting = (agent.pendingPermissions ?? []).map((request) => request.id).join(",");
      lines.set(chatTopics(agent.id)[1]!, `${agent.status}:${agent.updatedAt}:${agent.lastUserMessageAt ?? ""}:${agent.archivedAt ?? ""}:${waiting}:${pending}`);
      continue;
    }
    // Other plugins' background agents aren't tickets' either.
    if (!agent.workspaceId || agent.background) continue;
    const id = encodeId(agent.workspaceId);
    const waiting = (agent.pendingPermissions ?? []).map((request) => request.id).join(",");
    lines.set(id, `${lines.get(id) ?? ""}|${agent.id}:${agent.status}:${agent.updatedAt}:${agent.archivedAt ?? ""}:${waiting}`);
  }
  for (const [id, alias] of aliases) lines.set(alias, lines.get(id) ?? "");
  return lines;
}

export function changedTopics(previous: Map<string, string>, next: Map<string, string>): string[] {
  const changed = [...new Set([...previous.keys(), ...next.keys()])].filter((id) => previous.get(id) !== next.get(id));
  const chats = changed.filter((id) => id.startsWith("chat:"));
  const tickets = changed.filter((id) => !id.startsWith("chat:"));
  // A chat's change is its own: the board and the ticket pages don't look again for it. The inbox
  // does, for a permission its agent asks.
  return [...(tickets.length ? [TOPICS.issues, TOPICS.runs, TOPICS.inbox, ...tickets.map(issueTopic)] : []), ...(chats.length ? ["chats", ...chats, ...(tickets.length ? [] : [TOPICS.inbox])] : [])];
}

// Snoozes that have run out bring their rows back to the Inbox tab with nothing else changing.
export function snoozeClock(marks: Record<string, { snoozed?: { until: string } }>, now: number): string {
  return Object.entries(marks)
    .filter(([, mark]) => mark.snoozed && Date.parse(mark.snoozed.until) <= now)
    .map(([ticket]) => ticket)
    .sort()
    .join(",");
}

export interface WatchOptions {
  pollMs?: number;
  fallbackPollMs?: number;
  settleMs?: number;
}

export function watchLocal(paseo: LocalPaseo, deliver: (event: { topics: string[]; error?: string | null }) => void, signal: AbortSignal, options: WatchOptions = {}): void {
  const feed = liveFeed(paseo);
  let streaming = false;
  let previous: Map<string, string> | null = null;
  let clock: string | null = null;
  let failing: string | null = null;
  let timer: ReturnType<typeof setTimeout> | undefined;
  // A look when the next snooze runs out, so the row comes back on time rather than at the next poll.
  let wake: ReturnType<typeof setTimeout> | undefined;
  let running = false;
  let again = false;

  const pollMs = () => (streaming ? (options.fallbackPollMs ?? LOCAL_FALLBACK_POLL_MS) : (options.pollMs ?? LOCAL_POLL_MS));

  const tick = async () => {
    if (signal.aborted) return;
    // One look at a time; a change during a look gets one more look after it.
    if (running) {
      again = true;
      return;
    }
    running = true;
    clearTimeout(timer);
    try {
      const store = await readStore().catch(() => null);
      const next = await localFingerprints(paseo, store);
      // A chat message left waiting for its own turn goes on when the turn before it has ended.
      void pumpWaiting(paseo);
      if (signal.aborted) return;
      if (failing) deliver({ topics: [], error: (failing = null) });
      const nextClock = snoozeClock(store?.inbox ?? {}, Date.now());
      if (previous) {
        const topics = changedTopics(previous, next);
        if (topics.length) deliver({ topics });
        else if (nextClock !== clock) deliver({ topics: [TOPICS.inbox] });
      }
      previous = next;
      clock = nextClock;
      clearTimeout(wake);
      const end = nextSnoozeEnd(store?.inbox ?? {}, Date.now());
      // Timers hold at most ~24.8 days; a later snooze is seen by a later look.
      if (end !== null && end - Date.now() < 2 ** 31 - 1) wake = setTimeout(() => void tick(), end - Date.now() + 50);
    } catch (error) {
      const message = (error as Error).message;
      if (!signal.aborted && message !== failing) deliver({ topics: [], error: (failing = message) });
    } finally {
      running = false;
    }
    if (signal.aborted) return;
    if (again) {
      again = false;
      void tick();
    } else timer = setTimeout(tick, pollMs());
  };

  let settle: ReturnType<typeof setTimeout> | undefined;
  const changed = () => {
    if (signal.aborted || settle) return;
    settle = setTimeout(() => {
      settle = undefined;
      void tick();
    }, options.settleMs ?? LOCAL_SETTLE_MS);
  };

  const stops: (() => void)[] = [];
  signal.addEventListener(
    "abort",
    () => {
      clearTimeout(timer);
      clearTimeout(wake);
      clearTimeout(settle);
      for (const stop of stops) stop();
    },
    { once: true },
  );

  stops.push(onStoreChange(changed));
  if (feed) {
    // Listen first, so nothing between the first look and the stream starting is missed.
    stops.push(feed.listen(changed));
    feed.start().then(
      (stream) => {
        if (signal.aborted) return stream.release();
        streaming = true;
        stops.push(() => stream.release());
      },
      // No stream after all: the poll carries on at its usual pace.
      () => {},
    );
  }
  void tick();
}
