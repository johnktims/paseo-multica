// The local backend (issue #88): the host's own Paseo as the ticket store, read through the SDK the
// plugin server is handed (`context.paseo`). Tickets are workspaces, threads are agents'
// conversations, runs are agent turns; see paseo-model.ts for the mapping. Read side only: every
// write answers NotSupportedError until the later phases of #87.
import type { RpcOutput } from "@getpaseo/plugin";
import type { IssueCard, RunEntry, issueRpc } from "../shared/contracts.ts";
import { NotSupportedError, type Backend } from "./backend.ts";
import type { LocalAgent, LocalPaseo, LocalProject, LocalWorkspace, TimelineEntry } from "./paseo-api.ts";
import {
  agentsByWorkspace,
  agentSummaries,
  assignKeys,
  createdEvent,
  encodeId,
  labelOf,
  lastActivity,
  matchTicket,
  parseRunId,
  providerName,
  splitTurns,
  STATUSES,
  ticketMeta,
  TICKET_META,
  toCard,
  toRun,
  toRunEntries,
  toThread,
  toTranscript,
  type Turn,
} from "./paseo-model.ts";
import { extractPrRefs } from "./pr-refs.ts";
import { prSummaries } from "./prs.ts";
import { checkDir } from "./workdirs.ts";
import { buildTree } from "./tree.ts";

export const LOCAL_READ_ONLY = "Not available on a local connection yet";

const PAGE = 200;
const TIMELINE_PAGE = 200;
const TIMELINE_PAGES = 5;
const RECENT_RUNS = 5;

interface Provider {
  provider: string;
  label: string;
  available: boolean;
}

interface State {
  workspaces: LocalWorkspace[];
  agents: LocalAgent[];
  byWorkspace: Map<string, LocalAgent[]>;
  projects: Map<string, LocalProject>;
  providers: Provider[];
  labels: Map<string, string>;
  keys: Map<string, string>;
}

// Keys this process gave out, so they stay put for as long as the plugin runs even on a host whose
// workspaces take no metadata. And one key assignment at a time, so two boards loading together
// can't hand out the same number twice.
const givenKeys = new Map<string, string>();
let assigning: Promise<unknown> = Promise.resolve();

// Agent timelines, kept while the agent hasn't changed; a running agent is always read afresh.
const timelines = new Map<string, { stamp: string; entries: TimelineEntry[] }>();

async function listAll<T>(list: (options: { page: { limit: number; cursor?: string } }) => Promise<{ entries: T[]; pageInfo: { nextCursor: string | null; hasMore: boolean } }>): Promise<T[]> {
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
  throw new NotSupportedError(LOCAL_READ_ONLY);
}

export function paseoBackend(paseo: LocalPaseo): Backend {
  async function loadProviders(): Promise<Provider[]> {
    try {
      const snapshot = await paseo.providers.snapshot();
      return snapshot.entries.map((entry) => ({ provider: entry.provider, label: entry.label, available: entry.enabled !== false && entry.status !== "unavailable" }));
    } catch {
      return [];
    }
  }

  const keyOf = (workspace: LocalWorkspace) => ticketMeta(workspace).key ?? givenKeys.get(workspace.id);

  // Gives keys to the workspaces that have none and saves them in their metadata (everything else
  // under the plugin's key stays). One assignment at a time, from a list read inside it: a load that
  // listed the workspaces while another was saving keys must not number them again.
  async function ensureKeys(workspaces: LocalWorkspace[]): Promise<Map<string, string>> {
    if (workspaces.some((workspace) => !keyOf(workspace))) {
      const run = assigning.then(async () => {
        const current = await listAll((options) => paseo.workspaces.list(options));
        const known = current.map((workspace) => {
          const given = givenKeys.get(workspace.id);
          return given && !ticketMeta(workspace).key ? { ...workspace, metadata: { ...workspace.metadata, [TICKET_META]: { ...(workspace.metadata?.[TICKET_META] as object), key: given } } } : workspace;
        });
        const fresh = assignKeys(known);
        for (const [id, key] of fresh) givenKeys.set(id, key);
        for (const workspace of known) {
          const key = fresh.get(workspace.id);
          if (!key) continue;
          const meta = workspace.metadata?.[TICKET_META];
          // A host that can't store metadata keeps the key in memory (givenKeys).
          await paseo.workspaces
            .ref(workspace.id)
            .setMetadata({ [TICKET_META]: { ...(meta && typeof meta === "object" ? meta : {}), key } })
            .catch(() => {});
        }
      });
      assigning = run.catch(() => {});
      await run;
    }
    return new Map(workspaces.map((workspace) => [workspace.id, keyOf(workspace) ?? `${encodeId(workspace.projectId).slice(0, 3).toUpperCase()}-0`]));
  }

  async function load(): Promise<State> {
    const [workspaces, agentEntries, projects, providers] = await Promise.all([
      listAll((options) => paseo.workspaces.list(options)),
      listAll((options) => paseo.agents.list(options)),
      paseo.projects.list().then((result) => result.projects, () => [] as LocalProject[]),
      loadProviders(),
    ]);
    const agents = agentEntries.map((entry) => entry.agent);
    return {
      workspaces,
      agents,
      byWorkspace: agentsByWorkspace(agents),
      projects: new Map(projects.map((project) => [project.projectId, project])),
      providers,
      labels: new Map(providers.map((provider) => [provider.provider, provider.label])),
      keys: await ensureKeys(workspaces),
    };
  }

  const agentsOf = (state: State, workspace: LocalWorkspace) => state.byWorkspace.get(workspace.id) ?? [];
  const cardOf = (state: State, workspace: LocalWorkspace): IssueCard =>
    toCard(workspace, { key: state.keys.get(workspace.id)!, agents: agentsOf(state, workspace), providerLabels: state.labels, projects: state.projects });
  const nameOf = (state: State, agent: LocalAgent) => providerName(agent.provider, state.labels);

  // A ticket by its id (the encoded workspace id) or its key.
  function find(state: State, id: string): LocalWorkspace {
    const upper = id.toUpperCase();
    const workspace = state.workspaces.find((item) => encodeId(item.id) === id || state.keys.get(item.id) === upper);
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

  async function runsOf(state: State, workspace: LocalWorkspace): Promise<RunEntry[]> {
    const agents = agentsOf(state, workspace);
    const perAgent = await Promise.all(agents.map(async (agent) => toRunEntries(agent, await turnsOf(agent), nameOf(state, agent))));
    return perAgent.flat().sort((a, b) => a.createdAt.localeCompare(b.createdAt));
  }

  const usable = (state: State) =>
    state.providers
      .filter((provider) => provider.available)
      .map((provider) => ({ id: provider.provider, name: provider.label }))
      .sort((a, b) => a.name.localeCompare(b.name));

  const backend: Backend = {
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
      return { projectIds: [], issues: pinned.map((workspace) => ({ id: encodeId(workspace.id), identifier: state.keys.get(workspace.id)!, title: workspace.title?.trim() || workspace.name })) };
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

    async usableAgents() {
      return usable(await load());
    },

    async whoami() {
      const state = await load();
      // Every agent on a local host is the user's: the available providers and any in use.
      return { userId: "local", agentIds: [...new Set([...usable(state).map((agent) => agent.id), ...state.agents.map((agent) => agent.provider)])] };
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
        properties: branch ? [{ name: "Branch", value: branch }] : [],
      };
      return {
        ...card,
        description: meta.description ?? "",
        runs: [...runs].reverse().slice(0, RECENT_RUNS).map((entry) => toRun(entry, card)),
        agents: usable(state),
        details,
      };
    },

    async search({ query, includeClosed, limit }) {
      const state = await load();
      const docs = await Promise.all(
        state.workspaces.map(async (workspace) => {
          const agents = agentsOf(state, workspace);
          const threads = await Promise.all(agents.map(async (agent) => toThread(agent, await turnsOf(agent), nameOf(state, agent))));
          const comments = threads.flatMap((thread) => (thread ? [thread.root, ...thread.replies].map((comment) => comment.content) : []));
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
      const threads = await Promise.all(agents.map(async (agent) => toThread(agent, await turnsOf(agent), nameOf(state, agent))));
      return {
        threads: threads.filter((thread) => thread !== null).sort((a, b) => a.root.createdAt.localeCompare(b.root.createdAt)),
        workingAgents: [...new Set(agents.filter((agent) => agent.status === "running" || agent.activeTurn).map((agent) => nameOf(state, agent)))],
        agents: usable(state),
      };
    },

    async ticketActivity({ issueId }) {
      const state = await load();
      const workspace = find(state, issueId);
      return { events: createdEvent(workspace), runs: await runsOf(state, workspace), children: [] };
    },

    async runTranscript({ issueId, runId }) {
      const state = await load();
      const workspace = find(state, issueId);
      const parsed = parseRunId(runId);
      const agent = parsed ? agentsOf(state, workspace).find((item) => encodeId(item.id) === parsed.agent) : undefined;
      if (!parsed || !agent) throw new Error(`No run ${runId} on this ticket`);
      const turn = (await turnsOf(agent)).find((item) => item.firstSeq === parsed.seq);
      if (!turn) throw new Error(`No run ${runId} on this ticket`);
      return toTranscript(turn);
    },

    async ticketPrs({ issueId }) {
      const state = await load();
      const url = find(state, issueId).githubRuntime?.pullRequest?.url;
      return url ? prSummaries(extractPrRefs([url])) : [];
    },

    async prList() {
      return { rows: [], errors: [], fetchedAt: new Date().toISOString() };
    },

    async ticketWorkDir({ issueId }) {
      const state = await load();
      const workspace = find(state, issueId);
      const raw = workspace.workspaceDirectory ?? workspace.projectRootPath;
      const active = agentsOf(state, workspace).some((agent) => agent.status === "running");
      const checked = await checkDir(raw);
      if (!checked.ok) return { path: null, rawPath: raw ?? null, runId: null, active, reason: checked.reason.replace("The run's directory", "The workspace's directory").replace("The run has", "The workspace has") };
      return { path: checked.path, rawPath: raw, runId: null, active, reason: null };
    },

    async runWorkDirs() {
      const state = await load();
      const rows = await Promise.all(
        state.workspaces.map(async (workspace) => {
          const raw = workspace.workspaceDirectory ?? workspace.projectRootPath;
          const checked = await checkDir(raw);
          return checked.ok ? [{ issueId: encodeId(workspace.id), path: checked.path, rawPath: raw, active: agentsOf(state, workspace).some((agent) => agent.status === "running") }] : [];
        }),
      );
      return rows.flat();
    },

    // Derived from agent events in a later phase (#87).
    async inboxList() {
      return [];
    },
    async inboxCount() {
      return { unread: 0 };
    },

    addComment: async () => notSupported(),
    setPin: async () => notSupported(),
    assign: async () => notSupported(),
    setStatus: async () => notSupported(),
    quickCreate: async () => notSupported(),
    createIssue: async () => notSupported(),
    updateIssue: async () => notSupported(),
    cancelRun: async () => notSupported(),
    inboxAction: async () => notSupported(),
    inboxBulk: async () => notSupported(),
  };
  return backend;
}

// Forgets cached timelines and unsaved keys (tests).
export function resetPaseoBackend(): void {
  timelines.clear();
  givenKeys.clear();
  assigning = Promise.resolve();
}
