import { inboxPage } from "../shared/needs-me.ts";
// The local backend (issues #88, #89): the host's own Paseo as the ticket store, through the SDK the
// plugin server is handed (`context.paseo`). Tickets are workspaces, threads are agents'
// conversations, runs are agent turns; see paseo-model.ts for the mapping. Tickets with no
// workspace yet (drafts) and archived ones live in the plugin's own store (local-store.ts).
//
// Writes: creating a ticket with an agent creates a worktree workspace and an agent prompted with the
// ticket; without one it is a draft until it is assigned. Fields go into the workspace's metadata
// (title and labels are Paseo's own). A comment to an agent is `send` with activeTurnBehavior
// "queue" (behind a running turn, never interrupting it) and the outbox entry's key as its
// messageId, which Paseo keeps once. A comment on a ticket no agent reads is a note in its metadata.
// Stop is local-stop.ts. Archiving archives the workspace and keeps the ticket's fields.
import { keyPrefixes } from "./links.ts";
import type { RpcInput, RpcOutput } from "@getpaseo/plugin";
import { CHAT_INBOX_PREFIX, type InboxListEntry, type IssueCard, type PrListRow, type PrSummary, type RunEntry, type Thread, type issueRpc, type IssueChange, type QueuedOutcome, type createIssueRpc, type prListRpc } from "../shared/contracts.ts";
import { agentEvent, applyAction, bulkMarks, isRead, newestEvent, permissionEventId, permissionText, placeOf, prEvent, pruneMarks, type InboxMark, type InboxPlace, type LocalEvent } from "./local-inbox.ts";
import { NotSupportedError, type Backend } from "./backend.ts";
import { COMMENT_LIMIT, idempotencyKey } from "./comment-add.ts";
import { agentImages, checkImagesTaken, forgetRefusals, NOTE_IMAGES, promptText, recordSent, refusalFor, sendWithImages, sentFiles, withSentFiles } from "./uploads.ts";
import { newDraftId, readStore, updateStore, type ArchivedTicket, type Draft, type StoreData } from "./local-store.ts";
import { stopAgent, stopSupport } from "./local-stop.ts";
import { isChatAgent } from "./local-chat.ts";
import { chatFolder, localChats } from "./paseo-chat.ts";
import { queueOf, writeSupport, type LocalAgent, type LocalPaseo, type LocalProject, type LocalWorkspace, type QueueItem, type TimelineEntry } from "./paseo-api.ts";
import {
  agentChoices,
  agentsByWorkspace,
  agentSummaries,
  assigneeIdOf,
  assignKeys,
  canSteer,
  createdEvent,
  encodeId,
  labelOf,
  lastActivity,
  mainAgent,
  matchTicket,
  messageCommentId,
  noteThreads,
  notesOf,
  parseRunId,
  queuedCommentId,
  providerName,
  rawMeta,
  splitChoice,
  splitTurns,
  STATUSES,
  ticketMeta,
  TICKET_META,
  toCard,
  toRun,
  toRunEntries,
  toThread,
  toTranscript,
  type NoteRecord,
  type Turn,
} from "./paseo-model.ts";
import { extractPrRefs } from "./pr-refs.ts";
import { fetchPrs, prSummaries, toSummary, type RawPr } from "./prs.ts";
import { LIST_FIELDS, toRow, type RawListPr } from "./pr-list.ts";
import { checkDir } from "./workdirs.ts";
import { buildTree } from "./tree.ts";
import { publish } from "./watch/hub.ts";
import { issueTopic, TOPICS } from "./watch/diff.ts";

const PAGE = 200;
const TIMELINE_PAGE = 200;
const TIMELINE_PAGES = 5;
const RECENT_RUNS = 5;

export const NOT_ON_LOCAL = "Not available on a local connection";
export const ARCHIVED_TICKET = "This ticket's workspace is archived";

interface Provider {
  provider: string;
  label: string;
  available: boolean;
  models: { id: string; label?: string; isDefault?: boolean }[];
}

// What an assignee picker offers on a local connection: one entry per provider and model, so the
// model is chosen with the agent. `id` is "provider/model" (Paseo's own agent config), or the bare
// provider when Paseo lists no models for it.
export interface AgentChoice {
  id: string;
  name: string;
  group?: string;
}

type Extra = { kind: "draft"; draft: Draft } | { kind: "archived"; archived: ArchivedTicket };

interface State {
  // Live workspaces, then drafts and archived tickets as workspace-shaped records.
  workspaces: LocalWorkspace[];
  extras: Map<string, Extra>;
  agents: LocalAgent[];
  byWorkspace: Map<string, LocalAgent[]>;
  projects: Map<string, LocalProject>;
  providers: Provider[];
  labels: Map<string, string>;
  keys: Map<string, string>;
}

// Keys this process gave out, so they stay put for as long as the plugin runs even on a host whose
// workspaces take no metadata. And one key assignment at a time, so two boards loading together
// can't hand out the same number twice (creating a ticket takes its key the same way).
const givenKeys = new Map<string, string>();
let assigning: Promise<unknown> = Promise.resolve();

// A ticket that started as a draft keeps answering to the draft's id (a page opened on the draft
// stays on it), so its live topics go out under both ids: encoded workspace id → encoded draft id.
const draftAliases = new Map<string, string>();

// The `issue:` topics of a ticket: its own, and the draft id it started as, if any.
export function ticketTopics(encodedWorkspaceId: string): string[] {
  const alias = draftAliases.get(encodedWorkspaceId);
  return [issueTopic(encodedWorkspaceId), ...(alias ? [issueTopic(alias)] : [])];
}

// Agent timelines, kept while the agent hasn't changed; a running agent is always read afresh.
const timelines = new Map<string, { stamp: string; entries: TimelineEntry[] }>();

export async function listAll<T>(list: (options: { page: { limit: number; cursor?: string } }) => Promise<{ entries: T[]; pageInfo: { nextCursor: string | null; hasMore: boolean } }>): Promise<T[]> {
  const all: T[] = [];
  let cursor: string | undefined;
  for (let page = 0; page < 50; page++) {
    const result = await list({ page: { limit: PAGE, ...(cursor ? { cursor } : {}) } });
    all.push(...result.entries);
    if (!result.pageInfo?.hasMore || !result.pageInfo.nextCursor) break;
    cursor = result.pageInfo.nextCursor;
  }
  return all;
}

function notSupported(): never {
  throw new NotSupportedError(NOT_ON_LOCAL);
}

// A draft or archived ticket as the workspace-shaped record the mapping reads.
function draftRecord(draft: Draft, project: LocalProject | undefined): LocalWorkspace {
  const meta: Record<string, unknown> = { key: draft.key, notes: draft.notes };
  for (const field of ["description", "priority", "status", "dueDate", "startDate"] as const) if (draft[field]) meta[field] = draft[field];
  return {
    id: draft.id,
    projectId: draft.projectId,
    projectDisplayName: project?.projectDisplayName ?? "",
    projectRootPath: project?.projectRootPath ?? "",
    name: draft.title,
    title: draft.title,
    labels: draft.labels,
    metadata: { [TICKET_META]: meta },
    status: "",
    createdAt: draft.createdAt,
    activityAt: draft.updatedAt,
  };
}

function archivedRecord(ticket: ArchivedTicket): LocalWorkspace {
  return {
    id: ticket.workspaceId,
    projectId: ticket.projectId,
    projectDisplayName: ticket.projectDisplayName,
    projectRootPath: ticket.projectRootPath,
    name: ticket.title,
    title: ticket.title,
    labels: ticket.labels,
    metadata: { [TICKET_META]: ticket.meta },
    status: "",
    ...(ticket.createdAt ? { createdAt: ticket.createdAt } : {}),
    activityAt: ticket.archivedAt,
    archivingAt: ticket.archivedAt,
  };
}

const slug = (text: string) =>
  text
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 40)
    .replace(/-+$/, "");

// The branch (and worktree folder) a new ticket's workspace gets: "lw-4-retry-timeouts".
export function branchFor(key: string, title: string): string {
  return [key.toLowerCase(), slug(title)].filter(Boolean).join("-");
}

// What the agent is asked: the ticket's title, then its description.
export function promptFor(title: string, description: string | undefined): string {
  return description?.trim() ? `${title.trim()}\n\n${description.trim()}` : title.trim();
}

export class WaitingError extends Error {}

// A ticket's inbox event as the push path sees it (server/watch/local-push.ts).
export interface TicketEventView {
  card: IssueCard;
  event: LocalEvent;
  read: boolean;
  place: InboxPlace;
}

export type LocalBackend = Backend & {
  // A note on the ticket a workspace is, written by an agent (the plugin's agent tools).
  addNoteFrom(workspaceId: string, text: string, author: string): Promise<{ id: string; replayed: boolean }>;
  // The inbox event of the ticket a workspace is, read afresh (null: none, or no such ticket).
  inboxEventFor(workspaceId: string): Promise<TicketEventView | null>;
  // The ticket a workspace is, with what the inbox has on it, and the name its agents go by.
  ticketOf(workspaceId: string): Promise<{ card: IssueCard; mark: InboxMark | undefined; agentName(provider: string): string } | null>;
};

const INBOX_LIST_LIMIT = 60;

// Pull request states the plugin has learnt (a ticket page's PR list), as inbox events per ticket.
// The inbox reads these and never asks GitHub itself. An event keeps the time it was first seen.
const knownPrs = new Map<string, LocalEvent[]>();

export function rememberPrs(ticketId: string, prs: readonly PrSummary[], now = new Date().toISOString()): boolean {
  const before = knownPrs.get(ticketId) ?? [];
  const events = prs.flatMap((pr) => {
    const event = prEvent(ticketId, pr, now);
    if (!event) return [];
    const known = before.find((item) => item.id === event.id);
    return [known ? { ...event, at: known.at } : event];
  });
  if (events.length) knownPrs.set(ticketId, events);
  else knownPrs.delete(ticketId);
  return events.map((event) => event.id).join() !== before.map((event) => event.id).join();
}

// The open PRs of the host's live workspaces (Paseo knows each workspace's PR), read from GitHub at
// most once a minute, as the Multica PR list caches its own. Each read also teaches the inbox what
// those PRs need (rememberPrs), so a review request or failing checks show up without the ticket
// page having been opened. One local connection per host, so one cache.
const PR_LIST_MS = 60_000;
const PR_BATCH = 50;
let prListCache: { at: number; value: RpcOutput<typeof prListRpc> } | null = null;
let prListRunning: Promise<RpcOutput<typeof prListRpc>> | null = null;

export function paseoBackend(paseo: LocalPaseo): LocalBackend {
  async function loadProviders(): Promise<Provider[]> {
    try {
      const snapshot = await paseo.providers.snapshot();
      return snapshot.entries.map((entry) => ({ provider: entry.provider, label: entry.label, available: entry.enabled !== false && entry.status !== "unavailable", models: (entry.models ?? []) as Provider["models"] }));
    } catch {
      return [];
    }
  }

  const keyOf = (workspace: LocalWorkspace) => ticketMeta(workspace).key ?? givenKeys.get(workspace.id);

  // Gives keys to the workspaces that have none and saves them in their metadata (everything else
  // under the plugin's key stays). One assignment at a time, from a list read inside it: a load that
  // listed the workspaces while another was saving keys must not number them again. Drafts and
  // archived tickets always have keys; they are counted so no number is given twice.
  async function ensureKeys(workspaces: LocalWorkspace[], keyed: LocalWorkspace[]): Promise<Map<string, string>> {
    if (workspaces.some((workspace) => !keyOf(workspace))) {
      const run = assigning.then(async () => {
        const current = await listAll((options) => paseo.workspaces.list(options));
        const known = current.map((workspace) => {
          const given = givenKeys.get(workspace.id);
          return given && !ticketMeta(workspace).key ? { ...workspace, metadata: { ...workspace.metadata, [TICKET_META]: { ...rawMeta(workspace), key: given } } } : workspace;
        });
        const fresh = assignKeys([...known, ...keyed, ...reservedRecords()]);
        for (const [id, key] of fresh) givenKeys.set(id, key);
        for (const workspace of known) {
          const key = fresh.get(workspace.id);
          if (!key) continue;
          // A host that can't store metadata keeps the key in memory (givenKeys).
          await paseo.workspaces
            .ref(workspace.id)
            .setMetadata({ [TICKET_META]: { ...rawMeta(workspace), key } })
            .catch(() => {});
        }
      });
      assigning = run.catch(() => {});
      await run;
    }
    return new Map([...workspaces, ...keyed].map((workspace) => [workspace.id, keyOf(workspace) ?? `${encodeId(workspace.projectId).slice(0, 3).toUpperCase()}-0`]));
  }

  // The next key in a project, taken inside the key lock so a board load can't hand it out too.
  async function nextKey(projectId: string, projectName: string): Promise<string> {
    let key = "";
    const run = assigning.then(async () => {
      const [current, store] = await Promise.all([listAll((options) => paseo.workspaces.list(options)), readStore()]);
      const known = current.map((workspace) => {
        const given = givenKeys.get(workspace.id);
        return given && !ticketMeta(workspace).key ? { ...workspace, metadata: { [TICKET_META]: { key: given } } } : workspace;
      });
      const extras = [...store.drafts.map((draft) => draftRecord(draft, undefined)), ...store.archived.map(archivedRecord), ...reservedRecords()];
      const probe: LocalWorkspace = { id: "￿new", projectId, projectDisplayName: projectName, projectRootPath: "", name: "", status: "", activityAt: null, createdAt: "￿" };
      const fresh = assignKeys([...known, ...extras, probe]);
      key = fresh.get(probe.id)!;
      // Held until the ticket is saved with it, so neither another create nor a board load gives it out.
      reserved.set(key, projectId);
    });
    assigning = run.catch(() => {});
    await run;
    return key;
  }

  async function load(): Promise<State> {
    const [listed, agentEntries, allProjects, providers, store] = await Promise.all([
      listAll((options) => paseo.workspaces.list(options)),
      listAll((options) => paseo.agents.list(options)),
      paseo.projects.list().then((result) => result.projects, () => [] as LocalProject[]),
      loadProviders(),
      readStore().catch(() => ({ version: 1, drafts: [], archived: [], pinnedProjects: [], inbox: {}, chats: [] }) as StoreData),
    ]);
    // A chat's agent (issue #106) is never a ticket's, nor its scratch folder a ticket or a project.
    // Paseo's default lists leave background ones out already; a host that lists them anyway still
    // keeps them off the board.
    const chats = new Set(store.chats.map((chat) => chat.agentId));
    const scratch = chatFolder();
    const agents = agentEntries.map((entry) => entry.agent).filter((agent) => !agent.background && !isChatAgent(agent, chats));
    const workspaces = listed.filter((workspace) => !workspace.background && workspace.workspaceDirectory !== scratch && workspace.projectRootPath !== scratch);
    const projects = allProjects.filter((project) => project.projectRootPath !== scratch);
    for (const workspace of workspaces) {
      const draftId = ticketMeta(workspace).draftId;
      if (draftId) draftAliases.set(encodeId(workspace.id), encodeId(draftId));
    }
    const projectMap = new Map(projects.map((project) => [project.projectId, project]));
    const live = new Set(workspaces.map((workspace) => workspace.id));
    const extras = new Map<string, Extra>();
    const extraRecords: LocalWorkspace[] = [];
    for (const draft of store.drafts) {
      extras.set(draft.id, { kind: "draft", draft });
      extraRecords.push(draftRecord(draft, projectMap.get(draft.projectId)));
    }
    for (const ticket of store.archived) {
      // Still listed: the archive didn't go through, so the live workspace wins.
      if (live.has(ticket.workspaceId)) continue;
      extras.set(ticket.workspaceId, { kind: "archived", archived: ticket });
      extraRecords.push(archivedRecord(ticket));
    }
    return {
      workspaces: [...workspaces, ...extraRecords],
      extras,
      agents,
      byWorkspace: agentsByWorkspace(agents),
      projects: projectMap,
      providers,
      labels: new Map(providers.map((provider) => [provider.provider, provider.label])),
      keys: await ensureKeys(workspaces, extraRecords),
    };
  }

  const agentsOf = (state: State, workspace: LocalWorkspace) => state.byWorkspace.get(workspace.id) ?? [];
  function cardOf(state: State, workspace: LocalWorkspace): IssueCard {
    const card = toCard(workspace, { key: state.keys.get(workspace.id)!, agents: agentsOf(state, workspace), providerLabels: state.labels, projects: state.projects });
    const extra = state.extras.get(workspace.id);
    if (extra?.kind === "draft" && extra.draft.assignee) {
      return { ...card, assigneeId: extra.draft.assignee, assigneeName: providerName(extra.draft.assignee, state.labels), assigneeType: "agent" };
    }
    if (extra?.kind === "archived") {
      const manual = ticketMeta(workspace).status;
      const status = STATUSES.find((item) => item.key === (manual === "cancelled" ? "cancelled" : "done"))!;
      return { ...card, statusCategory: status.category, statusName: status.name, statusKey: status.key, assigneeId: extra.archived.assigneeId, assigneeName: extra.archived.assigneeName, assigneeType: extra.archived.assigneeId ? "agent" : null };
    }
    return card;
  }
  const nameOf = (state: State, agent: LocalAgent) => providerName(agent.provider, state.labels);

  // A ticket by its id (the encoded workspace or draft id), its key, or the draft it started as.
  function find(state: State, id: string): LocalWorkspace {
    const upper = id.toUpperCase();
    const workspace =
      state.workspaces.find((item) => encodeId(item.id) === id || state.keys.get(item.id) === upper) ??
      state.workspaces.find((item) => {
        const draftId = ticketMeta(item).draftId;
        return draftId !== undefined && encodeId(draftId) === id;
      });
    if (!workspace) throw new Error(`No workspace on this host is ticket ${id}`);
    return workspace;
  }

  async function timeline(agent: LocalAgent): Promise<TimelineEntry[]> {
    const stamp = `${agent.updatedAt}|${agent.status}|${agent.lastUserMessageAt ?? ""}`;
    const cached = timelines.get(agent.id);
    if (cached && cached.stamp === stamp && agent.status !== "running") return cached.entries;
    const handle = paseo.agents.ref(agent.id).timeline;
    let page = await handle.refetch({ direction: "tail", limit: TIMELINE_PAGE });
    const entries = [...page.entries];
    for (let i = 1; i < TIMELINE_PAGES && page.hasOlder && page.startCursor; i++) {
      page = await handle.refetch({ direction: "before", cursor: page.startCursor, limit: TIMELINE_PAGE });
      entries.unshift(...page.entries);
    }
    timelines.set(agent.id, { stamp, entries });
    return entries;
  }

  // A failed read costs that agent's thread and runs, not the page.
  const turnsOf = (agent: LocalAgent): Promise<Turn[]> => timeline(agent).then(splitTurns, () => []);

  // Messages waiting behind the agent's running turn (Paseo 0.20+; none on older hosts).
  async function queuedOf(agent: LocalAgent): Promise<QueueItem[]> {
    const queue = queueOf(paseo.agents.ref(agent.id));
    if (!queue) return [];
    try {
      return (await queue.list()).items ?? [];
    } catch {
      return [];
    }
  }

  async function runsOf(state: State, workspace: LocalWorkspace): Promise<RunEntry[]> {
    const agents = agentsOf(state, workspace);
    const perAgent = await Promise.all(agents.map(async (agent) => toRunEntries(agent, await turnsOf(agent), nameOf(state, agent), await queuedOf(agent))));
    return perAgent.flat().sort((a, b) => a.createdAt.localeCompare(b.createdAt));
  }

  // ---- Inbox (issue #90) ----

  interface TicketEvent {
    workspace: LocalWorkspace;
    card: IssueCard;
    event: LocalEvent;
  }

  // Each live ticket's newest event. Drafts and archived tickets have no agents, so none.
  async function ticketEvents(state: State, only?: (workspace: LocalWorkspace) => boolean): Promise<TicketEvent[]> {
    const live = state.workspaces.filter((workspace) => !state.extras.has(workspace.id) && (!only || only(workspace)));
    const found = await Promise.all(
      live.map(async (workspace): Promise<TicketEvent[]> => {
        const agents = agentsOf(state, workspace);
        const events = await Promise.all(agents.map(async (agent) => agentEvent(agent, await turnsOf(agent), nameOf(state, agent))));
        const card = cardOf(state, workspace);
        const event = newestEvent([...events, ...(knownPrs.get(card.id) ?? [])]);
        return event ? [{ workspace, card, event }] : [];
      }),
    );
    return found.flat().sort((a, b) => b.event.at.localeCompare(a.event.at));
  }

  function inboxRow({ card, event }: TicketEvent, mark: InboxMark | undefined): InboxListEntry {
    return {
      issueId: card.id,
      identifier: card.identifier,
      title: card.title,
      notificationId: event.id,
      commentId: event.commentId,
      at: event.at,
      read: isRead(event.id, mark),
      kind: event.kind,
      preview: event.preview,
      end: event.end ?? event.detail,
      otherUnread: [],
      actor: { name: event.actorName, kind: event.actorKind, emoji: null, id: event.actorId },
      status: { name: card.statusName, category: card.statusCategory },
      project: card.projectId ? { id: card.projectId, name: card.projectName ?? "Project" } : null,
      labels: (card.labels ?? []).map(({ name, color }) => ({ name, color })),
      assignee: card.assigneeId ? { kind: card.assigneeType === "member" ? "member" : "agent", id: card.assigneeId, name: card.assigneeName ?? "Agent" } : null,
      priority: card.priority || "none",
      dueDate: null,
      activity: card.activity ?? null,
    };
  }

  async function inboxState(): Promise<{ events: TicketEvent[]; marks: Record<string, InboxMark> }> {
    const [state, store] = await Promise.all([load(), readStore().catch(() => null)]);
    return { events: await ticketEvents(state), marks: store?.inbox ?? {} };
  }


  const usable = (state: State) =>
    state.providers
      .filter((provider) => provider.available)
      .map((provider) => ({ id: provider.provider, name: provider.label }))
      .sort((a, b) => a.name.localeCompare(b.name));

  // The pickers' choices: each available provider's models, its default model first.
  const choices = (state: State): AgentChoice[] => agentChoices(state.providers);

  // Reads the live tickets' PRs from GitHub (only tickets Paseo says have one) and learns what each
  // needs for the inbox. A ticket whose PR closed forgets its event.
  async function buildPrList(): Promise<RpcOutput<typeof prListRpc>> {
    const state = await load();
    const tickets = state.workspaces.filter((workspace) => !state.extras.has(workspace.id)).map((workspace) => ({ workspace, card: cardOf(state, workspace) }));
    const linked = tickets.flatMap(({ workspace, card }) => {
      const url = workspace.githubRuntime?.pullRequest?.url;
      const [ref] = url ? extractPrRefs([url]) : [];
      return ref ? [{ ref, card }] : [];
    });
    const errors: string[] = [];
    const rows: PrListRow[] = [];
    const seen = new Map<string, PrSummary[]>();
    for (let i = 0; i < linked.length; i += PR_BATCH) {
      const slice = linked.slice(i, i + PR_BATCH);
      try {
        const prs = await fetchPrs<RawPr & RawListPr>(slice.map((item) => item.ref), LIST_FIELDS);
        prs.forEach((pr, j) => {
          const { card } = slice[j]!;
          if (!pr) return;
          seen.set(card.id, [toSummary(pr)]);
          if (pr.state === "OPEN") rows.push(toRow({ id: card.id, identifier: card.identifier, title: card.title }, pr));
        });
      } catch (error) {
        errors.push((error as Error).message);
      }
    }
    // Only what was read is relearnt (a merged or closed PR drops its event); a failed batch keeps
    // what the inbox knew.
    let changed = false;
    for (const [ticket, prs] of seen) changed = rememberPrs(ticket, prs) || changed;
    if (changed) publish([TOPICS.inbox]);
    return { rows, errors, fetchedAt: new Date().toISOString() };
  }

  async function prList(refresh = false): Promise<RpcOutput<typeof prListRpc>> {
    if (!refresh && prListCache && Date.now() - prListCache.at < PR_LIST_MS) return prListCache.value;
    if (!prListRunning) {
      prListRunning = buildPrList()
        .then((value) => {
          prListCache = { at: Date.now(), value };
          return value;
        })
        .finally(() => {
          prListRunning = null;
        });
    }
    return prListRunning;
  }

  // The inbox learns PR states on its own, on the PR list's schedule: a look at the inbox starts a
  // read in the background when the last one is older than a minute; what it learns is published.
  function learnPrs(): void {
    if (prListRunning || (prListCache && Date.now() - prListCache.at < PR_LIST_MS)) return;
    void prList().catch(() => {});
  }

  // ---- Writes ----

  function canWrite(): void {
    const support = writeSupport(paseo);
    if (!support.ok) throw new Error(support.reason);
  }

  function projectOf(state: State, encoded: string | null): LocalProject {
    const project = encoded ? [...state.projects.values()].find((item) => encodeId(item.projectId) === encoded) : undefined;
    if (!project) throw new Error("Pick a project: a local ticket is a workspace in one of this host's projects");
    return project;
  }

  // "provider/model": Paseo refuses a bare provider id. A choice that names its model keeps it;
  // a bare provider gets its default model, else its first.
  async function agentConfig(state: State, choice: string): Promise<string> {
    const { provider, model: picked } = splitChoice(choice, state.providers);
    const known = state.providers.find((item) => item.provider === provider);
    if (!known) throw new Error(`No agent "${provider}" on this host`);
    if (!known.available) throw new Error(`${known.label} isn't available on this host`);
    if (picked) return `${provider}/${picked}`;
    let models = known.models;
    if (models.length === 0 && typeof paseo.providers.listModels === "function") models = (await paseo.providers.listModels(provider).catch(() => ({ models: [] }))).models ?? [];
    const model = models.find((item) => item.isDefault) ?? models[0];
    return model ? `${provider}/${model.id}` : provider;
  }

  async function setMeta(workspace: LocalWorkspace, change: (meta: Record<string, unknown>) => void): Promise<void> {
    const meta = rawMeta(workspace);
    change(meta);
    await paseo.workspaces.ref(workspace.id).setMetadata({ [TICKET_META]: meta });
    if (workspace.metadata) workspace.metadata[TICKET_META] = meta;
  }

  async function changeDraft(id: string, change: (draft: Draft) => void): Promise<Draft> {
    return updateStore((data) => {
      const draft = data.drafts.find((item) => item.id === id);
      if (!draft) throw new Error("This draft was started or removed meanwhile; reload the ticket");
      change(draft);
      draft.updatedAt = new Date().toISOString();
      return structuredClone(draft);
    });
  }

  async function changeArchived(workspaceId: string, change: (ticket: ArchivedTicket) => void): Promise<void> {
    await updateStore((data) => {
      const ticket = data.archived.find((item) => item.workspaceId === workspaceId);
      if (!ticket) throw new Error(ARCHIVED_TICKET);
      change(ticket);
    });
  }

  // Creates the ticket's worktree workspace and its agent, prompted with the ticket. Returns the
  // workspace id.
  async function startTicket(state: State, fields: { key: string; title: string; description?: string; priority?: string; dueDate?: string; startDate?: string; labels: string[]; notes?: NoteRecord[]; draftId?: string; status?: string }, project: LocalProject, provider: string): Promise<string> {
    const create = paseo.workspaces.create!;
    const config = await agentConfig(state, provider);
    const meta: Record<string, unknown> = { key: fields.key };
    for (const field of ["description", "priority", "dueDate", "startDate", "draftId"] as const) if (fields[field]) meta[field] = fields[field];
    // A status set by hand that the agent can't change by working (Blocked, Done, Cancelled) stays.
    if (fields.status && ["blocked", "done", "cancelled"].includes(fields.status)) meta.status = fields.status;
    if (fields.notes?.length) meta.notes = fields.notes;
    const branch = branchFor(fields.key, fields.title);
    let workspace: { id: string };
    try {
      workspace = await create({
        source: { kind: "worktree", cwd: project.projectRootPath, projectId: project.projectId, action: "branch-off", branchName: branch, worktreeSlug: branch },
        title: fields.title,
        metadata: { [TICKET_META]: meta },
      });
    } catch (error) {
      throw new Error(`Couldn't create a worktree in ${project.projectDisplayName}: ${(error as Error).message}`);
    }
    reserved.delete(fields.key);
    if (fields.draftId) draftAliases.set(encodeId(workspace.id), encodeId(fields.draftId));
    const handle = paseo.workspaces.ref(workspace.id);
    for (const label of fields.labels) await handle.setLabel?.(label, { assigned: true }).catch(() => {});
    const agent = await handle.agents!.create({ config: { provider: config }, prompt: promptFor(fields.title, fields.description), title: fields.title });
    await handle.setMetadata({ [TICKET_META]: { ...meta, assignee: agent.id } }).catch(() => {});
    publish([TOPICS.issues, TOPICS.runs, ...ticketTopics(encodeId(workspace.id))]);
    return workspace.id;
  }

  async function startDraft(state: State, draft: Draft, provider: string): Promise<string> {
    const project = state.projects.get(draft.projectId);
    if (!project) throw new Error("This draft's project is gone from this host");
    const id = await startTicket(state, { ...draft, draftId: draft.id }, project, provider);
    await updateStore((data) => {
      data.drafts = data.drafts.filter((item) => item.id !== draft.id);
    });
    publish([issueTopic(encodeId(draft.id))]);
    return id;
  }

  // The label names a label id (labelOf(name).id) stands for, from every ticket on the host.
  function labelName(state: State, labelId: string): string {
    for (const workspace of state.workspaces) for (const name of workspace.labels ?? []) if (labelOf(name).id === labelId) return name;
    throw new Error("That label isn't on this host any more");
  }

  async function addNote(state: State, workspace: LocalWorkspace, note: NoteRecord): Promise<{ id: string; replayed: boolean }> {
    const extra = state.extras.get(workspace.id);
    if (extra?.kind === "archived") throw new Error(ARCHIVED_TICKET);
    let replayed = false;
    const add = (notes: NoteRecord[]) => {
      if (notes.some((item) => item.id === note.id)) replayed = true;
      else notes.push(note);
    };
    if (extra?.kind === "draft") await changeDraft(extra.draft.id, (draft) => add(draft.notes));
    else
      await setMeta(workspace, (meta) => {
        const notes = notesOf(meta);
        add(notes);
        meta.notes = notes;
      });
    publish([...ticketTopics(encodeId(workspace.id))]);
    return { id: note.id, replayed };
  }

  // The agent a comment goes to: the one whose thread it replies in, else the ticket's assignee.
  function recipient(state: State, workspace: LocalWorkspace, parentId: string | null): LocalAgent | null {
    const agents = agentsOf(state, workspace);
    if (parentId) {
      const owner = agents.find((agent) => parentId.startsWith(`${encodeId(agent.id)}-`));
      if (owner) return owner;
    }
    return mainAgent(agents, ticketMeta(workspace).assignee);
  }

  async function alreadySent(agent: LocalAgent, messageId: string): Promise<boolean> {
    const queued = await queuedOf(agent);
    if (queued.some((item) => item.id === messageId)) return true;
    timelines.delete(agent.id);
    const entries = await timeline(agent).catch(() => [] as TimelineEntry[]);
    return entries.some((entry) => entry.item.type === "user_message" && entry.item.messageId === messageId);
  }

  const chat = localChats({
    paseo,
    timeline,
    forget: (agentId) => void timelines.delete(agentId),
    queuedOf,
    async agentConfig(choice) {
      return agentConfig({ providers: await loadProviders() } as State, choice);
    },
    async providerLabels() {
      return new Map((await loadProviders()).map((provider) => [provider.provider, provider.label]));
    },
    async projects() {
      return paseo.projects.list().then((result) => result.projects.filter((project) => project.projectRootPath !== chatFolder()));
    },
  });

  // The inbox: one row per ticket, and one per chat whose agent waits for a permission (issue #106).
  interface InboxItem {
    key: string;
    eventId: string;
    at: string;
    statusCategory: string;
    entry(mark: InboxMark | undefined): InboxListEntry;
  }

  async function inboxItems(): Promise<{ items: InboxItem[]; marks: Record<string, InboxMark> }> {
    const { events, marks } = await inboxState();
    const tickets = events.map((item): InboxItem => ({ key: item.card.id, eventId: item.event.id, at: item.event.at, statusCategory: item.card.statusCategory, entry: (mark) => inboxRow(item, mark) }));
    const chats = (await chat.inboxRows(marks).catch(() => [])).map((row): InboxItem => ({ key: row.key, eventId: row.eventId, at: row.entry.at, statusCategory: "in_progress", entry: (mark) => ({ ...row.entry, read: isRead(row.eventId, mark) }) }));
    return { items: [...tickets, ...chats].sort((a, b) => b.at.localeCompare(a.at)), marks };
  }

  const itemIn = (filter: InboxPlace, marks: Record<string, InboxMark>, now = Date.now()) => (item: InboxItem) => placeOf(item.eventId, marks[item.key], now) === filter;

  const backend: LocalBackend = {
    async tree() {
      const state = await load();
      const projects = [...state.projects.values()].map((project) => {
        const tickets = state.workspaces.filter((workspace) => workspace.projectId === project.projectId);
        const times = tickets.map((workspace) => lastActivity(workspace, agentsOf(state, workspace))).filter((time): time is string => Boolean(time));
        return { id: encodeId(project.projectId), title: project.projectDisplayName, issue_count: tickets.length, last_activity_at: times.sort().at(-1) ?? null };
      });
      return buildTree(projects, null, null);
    },

    async pins() {
      const state = await load();
      const pinned = state.workspaces.filter((workspace) => workspace.pinnedAt);
      const store = await readStore().catch(() => null);
      const projects = new Set([...state.projects.keys()].map(encodeId));
      return { projectIds: (store?.pinnedProjects ?? []).filter((id) => projects.has(id)), issues: pinned.map((workspace) => ({ id: encodeId(workspace.id), identifier: state.keys.get(workspace.id)!, title: workspace.title?.trim() || workspace.name })) };
    },

    async agents() {
      const state = await load();
      const cards = new Map(state.workspaces.map((workspace) => [workspace.id, cardOf(state, workspace)]));
      const live = state.agents.filter((agent) => agent.workspaceId && cards.has(agent.workspaceId) && !agent.archivedAt);
      const runs = new Map(
        await Promise.all(
          live.map(async (agent): Promise<[string, ReturnType<typeof toRun>[]]> => {
            const card = cards.get(agent.workspaceId!)!;
            const entries = toRunEntries(agent, await turnsOf(agent), nameOf(state, agent));
            return [agent.id, entries.map((entry) => toRun(entry, card))];
          }),
        ),
      );
      return agentSummaries(state.providers, live, (agent) => runs.get(agent.id) ?? []);
    },

    // Issue #138: what exists on this host (its labels, projects, statuses and the agents a ticket can
    // be assigned to). Who a row is from comes from the rows: local agents have no directory.
    async inboxFilterOptions() {
      const state = await load();
      const labels = new Set(state.workspaces.flatMap((workspace) => workspace.labels ?? []));
      return {
        labels: [...labels].map(labelOf).map(({ name, color }) => ({ name, color })),
        projects: [...state.projects.values()].map((project) => ({ name: project.projectDisplayName })),
        statuses: STATUSES.map(({ name, category }) => ({ name, category })),
        actors: [],
        assignees: choices(state).map((agent) => ({ kind: "agent" as const, id: agent.id, name: agent.name, emoji: null })),
        me: null,
      };
    },

    async usableAgents() {
      return choices(await load());
    },

    async whoami() {
      const state = await load();
      // Every agent on a local host is the user's: the available providers and any in use.
      return { userId: "local", agentIds: [...new Set([...usable(state).map((agent) => agent.id), ...choices(state).map((agent) => agent.id), ...state.agents.flatMap((agent) => [agent.provider, assigneeIdOf(agent)])])] };
    },

    async statuses() {
      return STATUSES.map(({ key, name, category, position }) => ({ key, name, category, position }));
    },

    async labels() {
      const state = await load();
      const names = new Set(state.workspaces.flatMap((workspace) => workspace.labels ?? []));
      return [...names].map(labelOf).sort((a, b) => a.name.localeCompare(b.name));
    },

    async issues({ projectIds }) {
      const state = await load();
      const wanted = projectIds ? new Set(projectIds) : null;
      return state.workspaces.filter((workspace) => !wanted || wanted.has(encodeId(workspace.projectId))).map((workspace) => cardOf(state, workspace));
    },

    async issue({ id }) {
      const state = await load();
      const workspace = find(state, id);
      const card = cardOf(state, workspace);
      const meta = ticketMeta(workspace);
      const runs = await runsOf(state, workspace);
      const branch = workspace.gitRuntime?.currentBranch;
      const extra = state.extras.get(workspace.id);
      const properties = [
        ...(branch ? [{ name: "Branch", value: branch }] : []),
        ...(extra?.kind === "draft" ? [{ name: "Workspace", value: "None yet: assign an agent to start it" }] : []),
        ...(extra?.kind === "archived" ? [{ name: "Workspace", value: "Archived" }] : []),
      ];
      const details: RpcOutput<typeof issueRpc>["details"] = {
        labels: card.labels ?? [],
        project: card.projectName ?? null,
        parent: null,
        subIssues: 0,
        blockedBy: [],
        blocking: [],
        dueDate: meta.dueDate ?? null,
        startDate: meta.startDate ?? null,
        stage: null,
        createdBy: null,
        createdAt: workspace.createdAt ?? card.lastActivityAt ?? new Date(0).toISOString(),
        updatedAt: card.updatedAt ?? workspace.createdAt ?? new Date(0).toISOString(),
        properties,
      };
      return {
        ...card,
        description: meta.description ?? "",
        runs: [...runs].reverse().slice(0, RECENT_RUNS).map((entry) => toRun(entry, card)),
        agents: choices(state),
        details,
      };
    },

    // No web app to link to; the keys are the ones given to this host's workspaces (issue #126).
    async linkScope() {
      const state = await load();
      return { appUrl: null, workspaceSlug: null, prefixes: keyPrefixes([...state.keys.values()]) };
    },

    async search({ query, includeClosed, limit }) {
      const state = await load();
      const docs = await Promise.all(
        state.workspaces.map(async (workspace) => {
          const agents = agentsOf(state, workspace);
          const threads = await Promise.all(agents.map(async (agent) => toThread(agent, await turnsOf(agent), nameOf(state, agent))));
          const notes = notesOf(rawMeta(workspace)).map((note) => note.text);
          const comments = [...threads.flatMap((thread) => (thread ? [thread.root, ...thread.replies].map((comment) => comment.content) : [])), ...notes];
          return { workspace, key: state.keys.get(workspace.id)!, comments };
        }),
      );
      const rank = { title: 0, description: 1, comment: 2 };
      const hits = docs.flatMap((doc) => {
        const match = matchTicket(doc, query);
        if (!match) return [];
        const card = cardOf(state, doc.workspace);
        if (includeClosed === false && (card.statusCategory === "done" || card.statusCategory === "cancelled")) return [];
        return [{ match, card }];
      });
      hits.sort((a, b) => rank[a.match.source] - rank[b.match.source] || (b.card.updatedAt ?? "").localeCompare(a.card.updatedAt ?? ""));
      return hits.slice(0, limit ?? 20).map(({ match, card }) => ({
        id: card.id,
        identifier: card.identifier,
        title: card.title,
        statusCategory: card.statusCategory,
        statusName: card.statusName,
        matchSource: match.source,
        number: Number(card.identifier.slice(card.identifier.lastIndexOf("-") + 1)),
        snippet: match.snippet,
        priority: card.priority,
        projectId: card.projectId,
        projectName: card.projectName ?? null,
        assigneeName: card.assigneeName,
        assigneeEmoji: null,
        updatedAt: card.updatedAt ?? null,
      }));
    },

    async comments({ issueId }) {
      const state = await load();
      const workspace = find(state, issueId);
      const agents = agentsOf(state, workspace);
      const threads = await Promise.all(agents.map(async (agent) => toThread(agent, await turnsOf(agent), nameOf(state, agent), await queuedOf(agent))));
      const sent = await sentFiles();
      const all: Thread[] = [...threads.filter((thread) => thread !== null), ...noteThreads(notesOf(rawMeta(workspace)))].map((thread) => ({ root: withSentFiles(thread.root, sent), replies: thread.replies.map((reply) => withSentFiles(reply, sent)) }));
      return {
        threads: all.sort((a, b) => a.root.createdAt.localeCompare(b.root.createdAt)),
        workingAgents: [...new Set(agents.filter((agent) => agent.status === "running" || agent.activeTurn).map((agent) => nameOf(state, agent)))],
        agents: usable(state),
      };
    },

    async ticketActivity({ issueId }) {
      const state = await load();
      const workspace = find(state, issueId);
      const agents = agentsOf(state, workspace);
      const permissions = agents.flatMap((agent) =>
        (agent.pendingPermissions ?? []).map((request) => ({ agentId: encodeId(agent.id), agentName: nameOf(state, agent), requestId: request.id, title: permissionText(request), description: request.description?.trim() || null, at: agent.attentionTimestamp ?? null })),
      );
      return { events: createdEvent(workspace, state.extras.get(workspace.id)?.kind === "draft"), runs: await runsOf(state, workspace), children: [], stop: stopSupport(agents[0] ? paseo.agents.ref(agents[0].id) : null), permissions };
    },

    async runTranscript({ issueId, runId }) {
      const state = await load();
      const workspace = find(state, issueId);
      const parsed = parseRunId(runId);
      const agent = parsed ? agentsOf(state, workspace).find((item) => encodeId(item.id) === parsed.agent) : undefined;
      if (!parsed || !agent) throw new Error(`No run ${runId} on this ticket`);
      if (parsed.queued) return [];
      const turn = (await turnsOf(agent)).find((item) => item.firstSeq === parsed.seq);
      if (!turn) throw new Error(`No run ${runId} on this ticket`);
      return toTranscript(turn);
    },

    async ticketPrs({ issueId }) {
      const state = await load();
      const workspace = find(state, issueId);
      const url = workspace.githubRuntime?.pullRequest?.url;
      const prs = url ? await prSummaries(extractPrRefs([url])) : [];
      // What the PR needs (a review, failing checks) becomes the ticket's inbox event.
      if (rememberPrs(encodeId(workspace.id), prs)) publish([TOPICS.inbox]);
      return prs;
    },

    async prList({ refresh }) {
      return prList(refresh === true);
    },

    async ticketWorkDir({ issueId }) {
      const state = await load();
      const workspace = find(state, issueId);
      const extra = state.extras.get(workspace.id);
      if (extra) return { path: null, rawPath: null, runId: null, active: false, reason: extra.kind === "draft" ? "This ticket has no workspace yet" : ARCHIVED_TICKET };
      const raw = workspace.workspaceDirectory ?? workspace.projectRootPath;
      const active = agentsOf(state, workspace).some((agent) => agent.status === "running");
      const checked = await checkDir(raw);
      if (!checked.ok) return { path: null, rawPath: raw ?? null, runId: null, active, reason: checked.reason.replace("The run's directory", "The workspace's directory").replace("The run has", "The workspace has") };
      return { path: checked.path, rawPath: raw, runId: null, active, reason: null };
    },

    async runWorkDirs() {
      const state = await load();
      const rows = await Promise.all(
        state.workspaces
          .filter((workspace) => !state.extras.has(workspace.id))
          .map(async (workspace) => {
            const raw = workspace.workspaceDirectory ?? workspace.projectRootPath;
            const checked = await checkDir(raw);
            return checked.ok ? [{ issueId: encodeId(workspace.id), path: checked.path, rawPath: raw, active: agentsOf(state, workspace).some((agent) => agent.status === "running") }] : [];
          }),
      );
      return rows.flat();
    },

    async inboxList({ filter }) {
      learnPrs();
      const { items, marks } = await inboxItems();
      const rows = items.filter(itemIn(filter, marks)).map((item) => item.entry(marks[item.key]));
      return filter === "inbox" ? inboxPage(rows, INBOX_LIST_LIMIT) : rows.slice(0, INBOX_LIST_LIMIT);
    },

    async inboxCount() {
      learnPrs();
      const { items, marks } = await inboxItems();
      return { unread: items.filter(itemIn("inbox", marks)).filter((item) => !isRead(item.eventId, marks[item.key])).length };
    },

    async addComment({ issueId, content, parentId, clientId, retry, files }) {
      if (!content.trim() && !files?.length) throw new Error("A comment needs some text.");
      if (content.length > COMMENT_LIMIT) throw new Error(`A comment holds at most ${COMMENT_LIMIT.toLocaleString("en-US")} characters; this one has ${content.length.toLocaleString("en-US")}.`);
      const state = await load();
      const workspace = find(state, issueId);
      const key = clientId ? idempotencyKey(clientId) : `paseo-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
      const isNote = parentId?.startsWith("note-") ?? false;
      const agent = isNote || state.extras.has(workspace.id) ? null : recipient(state, workspace, parentId);
      if (!agent) {
        // A note lives in the ticket's metadata, which holds text only (SWE-1658).
        if (files?.length) throw new Error(NOTE_IMAGES);
        const parent = parentId && isNote ? parentId : null;
        return addNote(state, workspace, { id: `note-${encodeId(key)}`, text: content, at: new Date().toISOString(), parentId: parent });
      }
      canWrite();
      const handle = paseo.agents.ref(agent.id);
      if (typeof handle.send !== "function") throw new Error("This host's Paseo doesn't let plugins send to agents");
      const id = messageCommentId(agent.id, key);
      // Paseo keeps one message per messageId, so a retry can't post twice; the check only tells the
      // outbox that an earlier attempt had already got through.
      const replayed = retry ? await alreadySent(agent, key) : false;
      if (!replayed) {
        // Images (SWE-1658) go with the message as Paseo prompt images; the files stay on this host
        // so the comment can show them.
        const { files: attached, images } = await agentImages(files);
        const who = nameOf(state, agent);
        checkImagesTaken(agent.id, who, images.length);
        const text = promptText(content, images.length);
        const extra = images.length ? { images } : {};
        await sendWithImages(agent.id, who, images.length, async () => {
          if (queueOf(handle)) await handle.send!(text, { activeTurnBehavior: "queue", messageId: key, ...extra });
          else {
            // No queue on this Paseo: sending now would interrupt the running turn, so wait for it.
            if (agent.status === "running" || agent.activeTurn) throw new WaitingError(`Waiting: ${who} is still working; this goes once it finishes`);
            await handle.send!(text, { messageId: key, ...extra });
          }
        });
        if (attached.length) await recordSent(id, attached);
      }
      timelines.delete(agent.id);
      publish([...ticketTopics(encodeId(workspace.id)), TOPICS.runs]);
      return { id, replayed };
    },

    async setPin({ projectId, pinned }) {
      await updateStore((data) => {
        data.pinnedProjects = pinned ? [...new Set([...data.pinnedProjects, projectId])] : data.pinnedProjects.filter((id) => id !== projectId);
      });
      return backend.pins({});
    },

    async assign({ issueId, agentId }) {
      canWrite();
      const state = await load();
      const workspace = find(state, issueId);
      const extra = state.extras.get(workspace.id);
      if (extra?.kind === "archived") throw new Error(ARCHIVED_TICKET);
      if (extra?.kind === "draft") {
        const draft = extra.draft;
        if (!agentId || draft.status === "backlog") {
          await changeDraft(draft.id, (item) => void (item.assignee = agentId));
          publish([TOPICS.issues, issueTopic(encodeId(draft.id))]);
          return { assigneeName: agentId ? providerName(agentId, state.labels) : null };
        }
        await startDraft(state, draft, agentId);
        return { assigneeName: providerName(agentId, state.labels) };
      }
      if (!agentId) {
        await setMeta(workspace, (meta) => void (meta.assignee = "none"));
        publish([TOPICS.issues, ...ticketTopics(encodeId(workspace.id))]);
        return { assigneeName: null };
      }
      // A new agent in the same workspace: a thread of its own, prompted with the ticket.
      const config = await agentConfig(state, agentId);
      const meta = ticketMeta(workspace);
      const handle = paseo.workspaces.ref(workspace.id);
      if (!handle.agents) throw new Error("This host's Paseo doesn't let plugins start agents");
      const title = workspace.title?.trim() || workspace.name;
      const agent = await handle.agents.create({ config: { provider: config }, prompt: promptFor(title, meta.description), title });
      await setMeta(workspace, (raw) => void (raw.assignee = agent.id));
      publish([TOPICS.issues, TOPICS.runs, ...ticketTopics(encodeId(workspace.id))]);
      return { assigneeName: providerName(agentId, state.labels) };
    },

    async setStatus({ issueId, status }) {
      const automatic = status === "auto";
      if (!automatic && !STATUSES.some((item) => item.key === status)) throw new Error(`"${status}" isn't a status`);
      const state = await load();
      const workspace = find(state, issueId);
      const extra = state.extras.get(workspace.id);
      if (extra?.kind === "draft") {
        const draft = await changeDraft(extra.draft.id, (item) => void (item.status = automatic ? "todo" : status));
        // Leaving Backlog starts the agent it was assigned to there, as on Multica.
        if (extra.draft.status === "backlog" && draft.status !== "backlog" && draft.assignee) await startDraft(state, draft, draft.assignee);
      } else if (extra?.kind === "archived") {
        await changeArchived(workspace.id, (ticket) => {
          if (automatic) delete ticket.meta.status;
          else ticket.meta.status = status;
        });
      } else {
        canWrite();
        await setMeta(workspace, (meta) => {
          if (automatic) delete meta.status;
          else meta.status = status;
        });
      }
      publish([TOPICS.issues, ...ticketTopics(encodeId(workspace.id))]);
      return { ok: true };
    },

    quickCreate: async () => notSupported(),

    async createIssue(input: RpcInput<typeof createIssueRpc>) {
      canWrite();
      const state = await load();
      const project = projectOf(state, input.projectId);
      const key = await nextKey(project.projectId, project.projectDisplayName);
      const status = input.status && STATUSES.some((item) => item.key === input.status) ? input.status : "todo";
      const priority = input.priority && input.priority !== "none" ? input.priority : undefined;
      const description = input.description.trim() ? input.description : undefined;
      try {
        if (input.assigneeId && status !== "backlog") {
          const id = await startTicket(state, { key, title: input.title, description, priority, labels: [], status }, project, input.assigneeId);
          return { id: encodeId(id), identifier: key };
        }
        const now = new Date().toISOString();
        const draft: Draft = { id: newDraftId(), key, projectId: project.projectId, title: input.title, labels: [], notes: [], createdAt: now, updatedAt: now, status, ...(description ? { description } : {}), ...(priority ? { priority } : {}), ...(input.assigneeId ? { assignee: input.assigneeId } : {}) };
        await updateStore((data) => void data.drafts.push(draft));
        publish([TOPICS.issues]);
        return { id: encodeId(draft.id), identifier: key };
      } finally {
        reserved.delete(key);
      }
    },

    async updateIssue({ issueId, change }) {
      const state = await load();
      const workspace = find(state, issueId);
      const extra = state.extras.get(workspace.id);
      if (extra?.kind === "archived") throw new Error(ARCHIVED_TICKET);
      if (["project", "parent", "addBlocker", "removeBlocker"].includes(change.kind)) notSupported();
      if (extra?.kind === "draft") await changeDraft(extra.draft.id, (draft) => applyToDraft(state, draft, change));
      else {
        canWrite();
        const handle = paseo.workspaces.ref(workspace.id);
        switch (change.kind) {
          case "title":
            if (typeof handle.setTitle !== "function") throw new Error("This host's Paseo doesn't let plugins rename workspaces");
            await handle.setTitle(change.value);
            break;
          case "addLabel":
          case "removeLabel":
            if (typeof handle.setLabel !== "function") throw new Error("This host's Paseo doesn't let plugins label workspaces");
            await handle.setLabel(labelName(state, change.labelId), { assigned: change.kind === "addLabel" });
            break;
          default:
            await setMeta(workspace, (meta) => applyToMeta(meta, change));
        }
      }
      publish([TOPICS.issues, ...ticketTopics(encodeId(workspace.id))]);
      return { ok: true };
    },

    async cancelRun({ issueId, runId }) {
      const state = await load();
      const workspace = find(state, issueId);
      const parsed = parseRunId(runId);
      const agent = parsed ? agentsOf(state, workspace).find((item) => encodeId(item.id) === parsed.agent) : undefined;
      if (!parsed || !agent) throw new Error(`No run ${runId} on this ticket`);
      const handle = paseo.agents.ref(agent.id);
      const queue = queueOf(handle);
      if (parsed.queued) {
        // A comment still waiting: take it back out of the queue.
        const item = queue ? (await queue.list()).items.find((entry) => entry.seq === parsed.seq) : undefined;
        if (!queue || !item) throw new Error("That comment has already reached the agent");
        await queue.withdraw(item.id);
      } else {
        await stopAgent(handle, agent.id);
        // Paseo holds the queue after a stop; Multica runs the comments queued behind a stopped run,
        // so they go on.
        if (queue) {
          const waiting = await queue.list().catch(() => ({ held: false, items: [] as QueueItem[] }));
          if (waiting.held && waiting.items[0]) await queue.promote(waiting.items[0].id, "steer").catch(() => {});
        }
      }
      timelines.delete(agent.id);
      publish([TOPICS.runs, TOPICS.issues, ...ticketTopics(encodeId(workspace.id))]);
      return { ok: true };
    },

    // The up arrow, Edit and Cancel on a comment waiting in an agent's queue (issue #188): Paseo's
    // own queue does both, as its composer's queue rows do. Any waiting comment can go (Paseo's rows
    // each have Send now); the ones before it still reach the agent with its next turn.
    async queuedComment({ issueId, commentId, runId, action }) {
      const state = await load();
      const workspace = find(state, issueId);
      const parsed = parseRunId(runId);
      const agent = parsed?.queued ? agentsOf(state, workspace).find((item) => encodeId(item.id) === parsed.agent) : undefined;
      if (!parsed || !agent) throw new Error(`No queued run ${runId} on this ticket`);
      const agentName = nameOf(state, agent);
      const handle = paseo.agents.ref(agent.id);
      const queue = queueOf(handle);
      const item = queue ? (await queue.list()).items.find((entry) => entry.seq === parsed.seq) : undefined;
      const answer = (outcome: QueuedOutcome, rest: { content?: string; parentId?: string | null } = {}) => ({ outcome, agentName, commentId: outcome === "withdrawn" ? null : commentId, content: rest.content ?? null, parentId: rest.parentId ?? null });
      if (!queue || !item || queuedCommentId(agent.id, item) !== commentId) return answer("started");
      const done = () => {
        timelines.delete(agent.id);
        publish([TOPICS.runs, TOPICS.issues, ...ticketTopics(encodeId(workspace.id))]);
      };
      if (action === "withdraw") {
        const result = (await queue.withdraw(item.id)) as { withdrawn?: boolean } | null | undefined;
        done();
        if (result && result.withdrawn === false) return answer("started");
        // Edit puts it back in the reply box of the agent's thread, which reaches the same agent.
        const thread = toThread(agent, await turnsOf(agent), agentName);
        return answer("withdrawn", { content: item.text, parentId: thread?.root.id ?? null });
      }
      const fresh = (await handle.refresh?.().catch(() => null))?.agent ?? agent;
      if (fresh.status !== "running") return answer("ended");
      if (!canSteer(fresh)) return answer("unsupported");
      const result = (await queue.promote(item.id, "steer")) as { promoted?: boolean } | null | undefined;
      done();
      return answer(result && result.promoted === false ? "started" : "steered");
    },

    // Marks the event the row showed (`notificationId`): a newer event on the ticket stays as it is.
    async inboxAction({ issueId, notificationId, action, until, at }) {
      // A chat's row is marked under its own id; a ticket's under its workspace's.
      const ticket = issueId.startsWith(CHAT_INBOX_PREFIX) ? issueId : encodeId(find(await load(), issueId).id);
      await updateStore((data) => {
        const mark = applyAction(data.inbox[ticket], notificationId, action, at ?? until, Date.now());
        if (Object.keys(mark).length) data.inbox[ticket] = mark;
        else delete data.inbox[ticket];
      });
      publish([TOPICS.inbox]);
      return { ok: true };
    },

    async inboxBulk({ action }) {
      const { items, marks } = await inboxItems();
      const rows = items.filter(itemIn("inbox", marks)).map((item) => ({ ticketId: item.key, eventId: item.eventId, read: isRead(item.eventId, marks[item.key]), statusCategory: item.statusCategory }));
      const current = new Map(items.map((item) => [item.key, item.eventId]));
      await updateStore((data) => {
        // Read over the store's own copy: a row action that landed meanwhile is kept.
        data.inbox = pruneMarks({ ...data.inbox, ...bulkMarks(rows, data.inbox, action) }, current, Date.now());
      });
      publish([TOPICS.inbox]);
      return { ok: true };
    },

    // Some rows only (issue #138): the client picked them by the action's rule.
    async inboxBulkRows({ action, rows }) {
      const { items, marks } = await inboxItems();
      const wanted = new Set(rows.map((row) => row.issueId));
      const picked = items
        .filter(itemIn("inbox", marks))
        .filter((item) => wanted.has(item.key))
        .map((item) => ({ ticketId: item.key, eventId: item.eventId, read: isRead(item.eventId, marks[item.key]), statusCategory: item.statusCategory }));
      const current = new Map(items.map((item) => [item.key, item.eventId]));
      await updateStore((data) => {
        data.inbox = pruneMarks({ ...data.inbox, ...bulkMarks(picked, data.inbox, action === "read" ? "read_all" : "archive_all") }, current, Date.now());
      });
      publish([TOPICS.inbox]);
      return { ok: true };
    },

    async archiveIssue({ issueId }) {
      const state = await load();
      const workspace = find(state, issueId);
      const extra = state.extras.get(workspace.id);
      if (extra?.kind === "archived") return { ok: true };
      const card = cardOf(state, workspace);
      const meta = rawMeta(workspace);
      if (meta.status !== "cancelled") meta.status = "done";
      const snapshot: ArchivedTicket = {
        workspaceId: workspace.id,
        projectId: workspace.projectId,
        projectDisplayName: card.projectName ?? workspace.projectDisplayName,
        projectRootPath: workspace.projectRootPath,
        title: card.title,
        labels: workspace.labels ?? [],
        meta: { ...meta, key: card.identifier },
        assigneeName: card.assigneeName,
        assigneeId: card.assigneeId,
        createdAt: workspace.createdAt ?? null,
        archivedAt: new Date().toISOString(),
      };
      if (extra?.kind === "draft") {
        await updateStore((data) => {
          data.drafts = data.drafts.filter((item) => item.id !== extra.draft.id);
          data.archived.push(snapshot);
        });
      } else {
        canWrite();
        const handle = paseo.workspaces.ref(workspace.id);
        if (typeof handle.archive !== "function") throw new Error("This host's Paseo doesn't let plugins archive workspaces");
        // Remembered first, so the ticket never drops off the board; forgotten again if Paseo refuses.
        await updateStore((data) => {
          data.archived = [...data.archived.filter((item) => item.workspaceId !== workspace.id), snapshot];
        });
        const result = await handle.archive().catch((error: Error) => ({ archivedAt: null, error: error.message }));
        if (result.error) {
          await updateStore((data) => {
            data.archived = data.archived.filter((item) => item.workspaceId !== workspace.id);
          });
          throw new Error(`Paseo didn't archive the workspace: ${result.error}`);
        }
      }
      publish([TOPICS.issues, TOPICS.runs, ...ticketTopics(encodeId(workspace.id))]);
      return { ok: true };
    },

    // Chat outside a ticket (issue #106): background agents of the plugin's (paseo-chat.ts).
    chats: (input) => chat.chats(input),
    chat: (input) => chat.chat(input),
    chatCreate: (input) => chat.chatCreate(input),
    chatSend: (input) => chat.chatSend(input),
    chatRead: (input) => chat.chatRead(input),
    chatArchive: (input) => chat.chatArchive(input),
    chatStop: (input) => chat.chatStop(input),
    chatUnsent: (input) => chat.chatUnsent(input),
    async imageSupport({ issueId, parentId, chatId }) {
      if (chatId) return chat.imageSupport(chatId);
      if (!issueId) return { reason: null };
      const state = await load();
      const workspace = find(state, issueId);
      const agent = parentId?.startsWith("note-") || state.extras.has(workspace.id) ? null : recipient(state, workspace, parentId ?? null);
      return { reason: agent ? refusalFor(agent.id, nameOf(state, agent)) : NOTE_IMAGES };
    },

    async respondPermission({ issueId, agentId, requestId, allow }) {
      // A chat's agent asking (from the chat, or its inbox row): answered there, its row read.
      if (issueId.startsWith(CHAT_INBOX_PREFIX)) {
        const asked = await chat.respond(issueId.slice(CHAT_INBOX_PREFIX.length), agentId, requestId, allow);
        timelines.delete(asked);
        await updateStore((data) => {
          data.inbox[issueId] = applyAction(data.inbox[issueId], permissionEventId(asked, requestId), "read", null, Date.now());
        });
        return { ok: true };
      }
      const state = await load();
      const workspace = find(state, issueId);
      const agent = agentsOf(state, workspace).find((item) => encodeId(item.id) === agentId);
      if (!agent) throw new Error("That agent isn't on this ticket any more");
      const handle = paseo.agents.ref(agent.id);
      if (typeof handle.respondToPermission !== "function") throw new Error("This host's Paseo doesn't let plugins answer permissions; open the agent in Paseo");
      await handle.respondToPermission({ requestId, response: allow ? { behavior: "allow" } : { behavior: "deny", message: "Denied from the ticket" } });
      // Answered here, so its inbox row counts as read.
      const ticket = encodeId(workspace.id);
      await updateStore((data) => {
        data.inbox[ticket] = applyAction(data.inbox[ticket], permissionEventId(agent.id, requestId), "read", null, Date.now());
      });
      timelines.delete(agent.id);
      publish([TOPICS.inbox, TOPICS.runs, ...ticketTopics(ticket)]);
      return { ok: true };
    },

    async inboxEventFor(workspaceId) {
      const state = await load();
      for (const agent of state.byWorkspace.get(workspaceId) ?? []) timelines.delete(agent.id);
      const [found] = await ticketEvents(state, (workspace) => workspace.id === workspaceId);
      if (!found) return null;
      const mark = (await readStore().catch(() => null))?.inbox[found.card.id];
      return { card: found.card, event: found.event, read: isRead(found.event.id, mark), place: placeOf(found.event.id, mark, Date.now()) };
    },

    async ticketOf(workspaceId) {
      const state = await load();
      const workspace = state.workspaces.find((item) => item.id === workspaceId);
      if (!workspace || state.extras.has(workspace.id)) return null;
      const card = cardOf(state, workspace);
      const mark = (await readStore().catch(() => null))?.inbox[card.id];
      return { card, mark, agentName: (provider) => providerName(provider, state.labels) };
    },

    async addNoteFrom(workspaceId, text, author) {
      const state = await load();
      const workspace = find(state, encodeId(workspaceId));
      return addNote(state, workspace, { id: `note-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`, text, at: new Date().toISOString(), parentId: null, author });
    },
  };
  return backend;
}

// Keys handed to tickets being created right now (not yet saved anywhere), with their project.
const reserved = new Map<string, string>();

function reservedRecords(): LocalWorkspace[] {
  return [...reserved].map(([key, projectId]) => ({ id: `reserved:${key}`, projectId, projectDisplayName: "", projectRootPath: "", name: "", status: "", activityAt: null, metadata: { [TICKET_META]: { key } } }));
}

function applyToMeta(meta: Record<string, unknown>, change: IssueChange): void {
  switch (change.kind) {
    case "priority":
      if (change.value === "none") delete meta.priority;
      else meta.priority = change.value;
      return;
    case "dueDate":
    case "startDate":
      if (change.value) meta[change.kind] = change.value;
      else delete meta[change.kind];
      return;
    case "description":
      if (change.value.trim()) meta.description = change.value;
      else delete meta.description;
      return;
  }
}

function applyToDraft(state: { workspaces: LocalWorkspace[] }, draft: Draft, change: IssueChange): void {
  switch (change.kind) {
    case "title":
      draft.title = change.value;
      return;
    case "addLabel":
    case "removeLabel": {
      const name = state.workspaces.flatMap((workspace) => workspace.labels ?? []).find((label) => labelOf(label).id === change.labelId);
      if (!name) throw new Error("That label isn't on this host any more");
      draft.labels = change.kind === "addLabel" ? [...new Set([...draft.labels, name])] : draft.labels.filter((label) => label !== name);
      return;
    }
    default: {
      const meta: Record<string, unknown> = { priority: draft.priority, dueDate: draft.dueDate, startDate: draft.startDate, description: draft.description };
      applyToMeta(meta, change);
      for (const field of ["priority", "dueDate", "startDate", "description"] as const) {
        const value = meta[field];
        if (typeof value === "string" && value) draft[field] = value;
        else delete draft[field];
      }
    }
  }
}

// Forgets cached timelines and unsaved keys (tests).
export function resetPaseoBackend(): void {
  forgetRefusals();
  timelines.clear();
  knownPrs.clear();
  prListCache = null;
  prListRunning = null;
  givenKeys.clear();
  reserved.clear();
  draftAliases.clear();
  assigning = Promise.resolve();
}
