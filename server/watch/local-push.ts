import { needsMe } from "../../shared/needs-me.ts";
// Phone push for a local (Paseo) connection's inbox (issue #90). Multica pushes come from a watcher
// polling the inbox; a local connection's events are agent events, so Paseo's own lifecycle hooks
// announce them the moment they happen: `agent.turn.after` (finished, asked a question, failed) and
// `agent.permission.before` (waiting for a permission). Each goes through the same settings, rate
// limit and message shape as Multica pushes (notify.ts, push.ts), naming the connection when the
// host has several and opening the ticket on it.
//
// Not pushed: a chat's reply or permission (issue #106: chats have no push yet; a chat's permission
// shows in its inbox row); a turn that was stopped (by you, or by Paseo); an event already pushed (by its id,
// and Paseo drops a repeated key too); an event you have already read, archived or snoozed; a kind
// switched off. On a Paseo without hooks nothing is pushed for a local connection.
import type { PluginServerContext } from "@getpaseo/plugin/server";
import { isLocalConnection, type Connection, type PushPrefs } from "../../shared/contracts.ts";
import { withConnection } from "../connection.ts";
import type { Connections } from "../connections.ts";
import { isRead, permissionEvent, placeOf, pushKindOf, type LocalEvent, type PermissionRequest } from "../local-inbox.ts";
import { localPaseo } from "../paseo-api.ts";
import { paseoBackend, ticketTopics, type TicketEventView } from "../paseo-backend.ts";
import { chatTopics, pumpChat } from "../paseo-chat.ts";
import { encodeId } from "../paseo-model.ts";
import { TOPICS } from "./diff.ts";
import { publish } from "./hub.ts";
import type { PushSender } from "./notify.ts";
import { localPushMessage, type PushFrom } from "./push.ts";

// A finished turn's event must be this recent to be the turn that just ended (not an older one
// found because the newest was stopped).
const FRESH_MS = 5 * 60_000;
const RETRY_MS = 400;
const REMEMBERED = 500;

// Why an event is not pushed, or null to push it. Pure.
export function skipReason(view: Pick<TicketEventView, "event" | "read" | "place"> & Partial<Pick<TicketEventView, "card">>, prefs: PushPrefs, pushed: ReadonlySet<string>): string | null {
  if (!prefs.enabled) return "push is off";
  if (pushed.has(view.event.id)) return "already pushed";
  if (view.read) return "already read";
  if (view.place !== "inbox") return `already ${view.place}`;
  const kind = pushKindOf(view.event.kind);
  if (!prefs.kinds.includes(kind)) return `${kind} is switched off`;
  const event = view.event;
  if (prefs.onlyNeedsMe !== false && !needsMe({ kind: event.kind, ticket: true, agent: event.actorKind === "agent", end: event.end, status: view.card?.statusCategory })) return "routine update";
  return null;
}

// Whether an event found after a turn ended is that turn's own.
export function fromThisTurn(event: LocalEvent, agentId: string, now: number): boolean {
  return event.id.startsWith(`${encodeId(agentId)}-`) && event.kind !== "permission_requested" && now - Date.parse(event.at) < FRESH_MS;
}

interface HookAgent {
  id: string;
  workspaceId: string | null;
  provider: string;
  background?: boolean;
}

type AddHook = (name: string, handler: (payload: never, context: { paseo: unknown }) => Promise<unknown>) => () => void;

export function localPushHooks(server: Partial<Pick<PluginServerContext, "addHook">>, all: Pick<Connections, "list">, sender: PushSender, now: () => number = Date.now): () => void {
  if (typeof server.addHook !== "function") return () => {};
  const addHook = server.addHook.bind(server) as unknown as AddHook;
  const pushed = new Set<string>();

  function remember(id: string) {
    pushed.add(id);
    if (pushed.size > REMEMBERED) pushed.delete(pushed.values().next().value!);
  }

  async function localConnection(paseo: unknown): Promise<{ connection: Connection; from: PushFrom } | null> {
    const list = await all.list(paseo).catch(() => [] as Connection[]);
    const connection = list.find(isLocalConnection);
    if (!connection) return null;
    return { connection, from: { connection: connection.id, label: list.length > 1 ? connection.label : null } };
  }

  async function deliver(paseo: unknown, find: (backend: ReturnType<typeof paseoBackend>) => Promise<TicketEventView | null>) {
    const api = localPaseo(paseo);
    if (!api) return;
    const local = await localConnection(paseo);
    if (!local) return;
    const view = await withConnection(local.connection, () => find(paseoBackend(api)));
    if (!view) return;
    const prefs = await sender.prefs();
    const skip = skipReason(view, prefs, pushed);
    if (skip) {
      console.log(`[multica] push skipped ${view.card.identifier} (${view.event.kind}): ${skip}`);
      return;
    }
    if (sender.rateLimited()) {
      console.log(`[multica] push skipped ${view.card.identifier}: rate limited a moment ago`);
      return;
    }
    remember(view.event.id);
    await sender.send(localPushMessage(view.card, view.event, local.from));
  }

  // Hooks don't hold Paseo up: the work runs after the hook returns.
  const later = (work: () => Promise<void>) => {
    void work().catch((error: unknown) => console.error(`[multica] local push failed: ${(error as Error).message}`));
  };

  const stopTurn = addHook("agent.turn.after", async (payload: never, context) => {
    const { agent, outcome } = payload as { agent: HookAgent; outcome: { kind: string } };
    // A background agent may be a chat's (issue #106): the message waiting for its own turn goes
    // now, and the chat hears of the reply. Chats aren't pushed.
    if (agent.background) {
      later(async () => {
        const api = localPaseo(context.paseo);
        const local = api ? await localConnection(context.paseo) : null;
        if (!api || !local) return;
        await withConnection(local.connection, async () => {
          publish(chatTopics(agent.id));
          await pumpChat(api, agent.id);
        });
      });
      return;
    }
    if (!agent.workspaceId || outcome.kind === "canceled") return;
    const workspaceId = agent.workspaceId;
    later(() =>
      deliver(context.paseo, async (backend) => {
        // The turn's last message may land just after the hook: look once more if it isn't there.
        // The live stream may have read the ticket before that message landed, so the open lists
        // are told again once the finished turn has been read.
        try {
          for (let attempt = 0; attempt < 2; attempt++) {
            const view = await backend.inboxEventFor(workspaceId);
            if (view && fromThisTurn(view.event, agent.id, now())) return view;
            if (attempt === 0) await new Promise((done) => setTimeout(done, RETRY_MS));
          }
          return null;
        } finally {
          publish([TOPICS.inbox, TOPICS.runs, ...ticketTopics(encodeId(workspaceId))]);
        }
      }),
    );
  });

  const stopPermission = addHook("agent.permission.before", async (payload: never, context) => {
    const { agent, request } = payload as { agent: HookAgent; request: PermissionRequest };
    if (!agent.workspaceId || agent.background) return;
    const workspaceId = agent.workspaceId;
    later(() =>
      deliver(context.paseo, async (backend) => {
        const ticket = await backend.ticketOf(workspaceId);
        if (!ticket) return null;
        const event = permissionEvent(agent.id, ticket.agentName(agent.provider), request, new Date(now()).toISOString());
        return { card: ticket.card, event, read: isRead(event.id, ticket.mark), place: placeOf(event.id, ticket.mark, now()) };
      }),
    );
  });

  return () => {
    stopTurn();
    stopPermission();
  };
}
