// Invented Paseo records in the shapes a 0.20 daemon sends them (workspaces.list, agents.list,
// projects.list, providers.snapshot and agent timelines), for the local backend's tests, and a
// stub of the SDK calls the backend makes. Nothing here comes from a real host.
import type { AgentCreateOptions, AgentStartOptions, LocalAgent, LocalPaseo, LocalProject, LocalWorkspace, QueueItem, TimelineEntry } from "./paseo-api.ts";

export const PROJECTS: LocalProject[] = [
  { projectId: "prj_0a1b2c3d4e5f6071", projectDisplayName: "lumen-web", projectRootPath: "/srv/code/lumen-web" },
  { projectId: "prj_1b2c3d4e5f607182", projectDisplayName: "status-api", projectRootPath: "/srv/code/status-api" },
];

function workspace(id: string, project: LocalProject, title: string, extra: Partial<LocalWorkspace> = {}): LocalWorkspace {
  return {
    id,
    projectId: project.projectId,
    projectDisplayName: project.projectDisplayName,
    projectRootPath: project.projectRootPath,
    workspaceDirectory: `/srv/worktrees/${id.slice(4, 10)}`,
    name: title,
    title,
    labels: [],
    metadata: {},
    status: "done",
    createdAt: "2026-03-02T09:00:00.000Z",
    activityAt: null,
    lastUserMessageAt: null,
    pinnedAt: null,
    archivingAt: null,
    gitRuntime: { currentBranch: title.toLowerCase().replace(/\s+/g, "-") },
    githubRuntime: null,
    ...extra,
  };
}

export const WORKSPACES: LocalWorkspace[] = [
  workspace("wks_aaaa000000000001", PROJECTS[0]!, "Retry timeouts on checkout", {
    labels: ["bug"],
    metadata: { "multica.ticket": { key: "LW-1", priority: "high", description: "Checkout gives up after 5 s." } },
    createdAt: "2026-03-02T09:00:00.000Z",
    status: "attention",
  }),
  workspace("wks_aaaa000000000002", PROJECTS[0]!, "Dark mode for settings", { labels: ["feature", "design"], createdAt: "2026-03-02T10:00:00.000Z", status: "running" }),
  workspace("wks_aaaa000000000003", PROJECTS[0]!, "Upgrade the router", { labels: ["tech debt"], createdAt: "2026-03-02T11:00:00.000Z" }),
  workspace("wks_bbbb000000000001", PROJECTS[1]!, "Export incident history", {
    metadata: { "multica.ticket": { status: "backlog", priority: "low" } },
    createdAt: "2026-03-02T12:00:00.000Z",
    pinnedAt: "2026-03-03T08:00:00.000Z",
  }),
];

function agent(id: string, workspaceId: string, extra: Partial<LocalAgent> = {}): LocalAgent {
  return {
    id,
    provider: "fake-agent",
    model: "echo-1",
    cwd: "/srv/worktrees/x",
    workspaceId,
    status: "idle",
    activeTurn: null,
    createdAt: "2026-03-02T09:01:00.000Z",
    updatedAt: "2026-03-02T09:05:00.000Z",
    lastUserMessageAt: "2026-03-02T09:04:00.000Z",
    title: null,
    archivedAt: null,
    ...extra,
  };
}

export const AGENTS: LocalAgent[] = [
  agent("11111111-1111-4111-8111-111111111111", "wks_aaaa000000000001"),
  agent("22222222-2222-4222-8222-222222222222", "wks_aaaa000000000002", {
    status: "running",
    activeTurn: { turnId: "turn-1", startedAt: "2026-03-02T10:02:00.000Z" },
    createdAt: "2026-03-02T10:01:00.000Z",
    lastUserMessageAt: "2026-03-02T10:02:00.000Z",
  }),
];

const entry = (seq: number, at: string, turnId: string | undefined, item: TimelineEntry["item"]): TimelineEntry => ({ item, timestamp: at, seqStart: seq, seqEnd: seq, ...(turnId ? { turnId } : {}) });

export const TIMELINES: Record<string, TimelineEntry[]> = {
  [AGENTS[0]!.id]: [
    entry(1, "2026-03-02T09:01:00.000Z", "turn-1", { type: "user_message", text: "Retry slow payment calls twice." }),
    entry(2, "2026-03-02T09:01:05.000Z", "turn-1", { type: "tool_call", name: "shell", status: "completed", detail: { type: "shell", command: "npm test -- checkout", output: "12 passing" } }),
    entry(3, "2026-03-02T09:01:30.000Z", "turn-1", { type: "assistant_message", text: "Checkout now retries twice." }),
    entry(4, "2026-03-02T09:04:00.000Z", "turn-2", { type: "user_message", text: "Also cover a 429." }),
    entry(5, "2026-03-02T09:04:10.000Z", "turn-2", { type: "reasoning", text: "Look for the Retry-After header." }),
    entry(6, "2026-03-02T09:04:40.000Z", "turn-2", { type: "assistant_message", text: "A 429 waits for Retry-After." }),
  ],
  [AGENTS[1]!.id]: [
    entry(1, "2026-03-02T10:02:00.000Z", "turn-1", { type: "user_message", text: "Make settings follow the dark theme." }),
    entry(2, "2026-03-02T10:02:03.000Z", "turn-1", { type: "tool_call", name: "shell", status: "running", detail: { type: "shell", command: "npm run storybook" } }),
  ],
};

export const PROVIDERS = [
  { provider: "claude", label: "Claude", enabled: false, status: "unavailable" },
  { provider: "fake-agent", label: "Fake agent", enabled: true, status: "available", models: [{ id: "echo-mini", label: "Echo mini" }, { id: "echo-1", label: "Echo 1", isDefault: true }] },
];

export interface StubPaseo extends LocalPaseo {
  metadataWrites: { id: string; patch: Record<string, unknown> }[];
  timelineReads: string[];
  // Writes, in order: every send as Paseo got it, workspaces and agents created, archives, stops.
  sends: { agentId: string; text: string; messageId?: string; activeTurnBehavior?: string; delivered: "turn" | "queued" | "duplicate" | "interrupted" | "steered" }[];
  created: { workspaces: { id: string; options: unknown }[]; agents: { id: string; workspaceId: string; options: AgentCreateOptions | AgentStartOptions }[] };
  archived: string[];
  stops: string[];
  // Queued messages promoted, with the mode asked for ("steer" joins the running turn).
  promotes: { agentId: string; messageId: string; mode?: string }[];
  permissionAnswers: { agentId: string; requestId: string; behavior: string }[];
  // Live updates: listeners on agents.subscribe and workspaces.subscribe, and the streams asked for.
  listeners: Set<() => void>;
  streams: number;
  // Tell the listeners something changed.
  changed(): void;
  agent(id: string): LocalAgent;
  // What a running agent does when its turn ends: the queued messages go together as one turn.
  finishTurn(agentId: string, reply?: string): void;
  // A turn that fails as Paseo writes it: a "[System Error]" note, the agent in error.
  failTurn(agentId: string, message: string): void;
  // The agent asks for a permission and waits.
  ask(agentId: string, request: { id: string; title: string; description?: string }): void;
  queueOf(agentId: string): { held: boolean; items: QueueItem[] };
}

interface StubOptions {
  workspaces?: LocalWorkspace[];
  agents?: LocalAgent[];
  metadataFails?: boolean;
  metadataDelayMs?: number;
  newestFirst?: boolean;
  // A Paseo before the write calls (0.19): no workspaces.create, no send queue.
  readOnly?: boolean;
  // A Paseo that sends but has no queue (activeTurnBehavior "queue" unknown).
  noQueue?: boolean;
  // An SDK whose agent handle has its own stop.
  sdkStop?: boolean;
  archiveError?: string;
  // Timelines beside (or instead of) the default ones, by agent id.
  timelines?: Record<string, TimelineEntry[]>;
  // An SDK whose agents and workspaces stream their changes (agents.subscribe, workspaces.subscribe).
  streaming?: boolean;
  // An SDK without agents.create (an agent can only start in a workspace): no chats (issue #106).
  noChat?: boolean;
}

// The SDK calls the local backend makes, answered from copies of the records above.
export function stubPaseo(options: StubOptions = {}): StubPaseo {
  const workspaces: LocalWorkspace[] = structuredClone(options.workspaces ?? WORKSPACES);
  const agents: LocalAgent[] = structuredClone(options.agents ?? AGENTS);
  const timelines: Record<string, TimelineEntry[]> = structuredClone({ ...TIMELINES, ...options.timelines });
  const queues = new Map<string, { held: boolean; items: QueueItem[] }>();
  let made = 0;
  const now = () => new Date().toISOString();
  const queueFor = (id: string) => {
    let queue = queues.get(id);
    if (!queue) queues.set(id, (queue = { held: false, items: [] }));
    return queue;
  };
  const lastSeq = (id: string) => (timelines[id] ?? []).at(-1)?.seqStart ?? 0;
  const turnCount = (id: string) => new Set((timelines[id] ?? []).map((item) => item.turnId)).size;
  const startTurn = (id: string, messages: { text: string; messageId?: string }[]) => {
    const target = agents.find((item) => item.id === id)!;
    const turnId = `turn-${turnCount(id) + 1}`;
    const at = now();
    for (const message of messages) (timelines[id] ??= []).push(entry(lastSeq(id) + 1, at, turnId, { type: "user_message", text: message.text, ...(message.messageId ? { messageId: message.messageId } : {}) }));
    target.status = "running";
    target.activeTurn = { turnId, startedAt: at };
  };
  const seen = (id: string, messageId?: string) =>
    Boolean(messageId) && ((timelines[id] ?? []).some((item) => item.item.messageId === messageId) || queueFor(id).items.some((item) => item.id === messageId));

  const stub: StubPaseo = {
    metadataWrites: [],
    timelineReads: [],
    sends: [],
    created: { workspaces: [], agents: [] },
    archived: [],
    stops: [],
    promotes: [],
    permissionAnswers: [],
    listeners: new Set(),
    streams: 0,
    changed() {
      for (const listener of stub.listeners) listener();
    },
    agent: (id) => agents.find((item) => item.id === id)!,
    failTurn(agentId, message) {
      const target = agents.find((item) => item.id === agentId)!;
      (timelines[agentId] ??= []).push(entry(lastSeq(agentId) + 1, now(), target.activeTurn?.turnId, { type: "tool_call", name: "shell", status: "failed", detail: { type: "shell", command: "npm test" } }));
      (timelines[agentId] ??= []).push(entry(lastSeq(agentId) + 1, now(), undefined, { type: "assistant_message", text: `[System Error] ${message}` }));
      target.status = "error";
      target.lastError = message;
      target.activeTurn = null;
      target.updatedAt = now();
    },
    ask(agentId, request) {
      const target = agents.find((item) => item.id === agentId)!;
      target.pendingPermissions = [...(target.pendingPermissions ?? []), { id: request.id, title: request.title, ...(request.description ? { description: request.description } : {}) }];
      target.attentionTimestamp = now();
    },
    finishTurn(agentId, reply = "Done.") {
      const target = agents.find((item) => item.id === agentId)!;
      (timelines[agentId] ??= []).push(entry(lastSeq(agentId) + 1, now(), target.activeTurn?.turnId, { type: "assistant_message", text: reply }));
      target.updatedAt = now();
      target.status = "idle";
      target.activeTurn = null;
      const queue = queueFor(agentId);
      if (queue.held || queue.items.length === 0) return;
      const waiting = queue.items.splice(0);
      startTurn(
        agentId,
        waiting.map((item) => ({ text: item.text, messageId: item.id })),
      );
    },
    queueOf: (agentId) => structuredClone(queueFor(agentId)),
    workspaces: {
      async list(listOptions?: { page?: { limit: number; cursor?: string }; subscribe?: object }) {
        pageLimit(listOptions?.page);
        const entries = structuredClone(workspaces);
        if (listOptions?.subscribe) stub.streams++;
        return { entries: options.newestFirst ? entries.reverse() : entries, pageInfo: { nextCursor: null, hasMore: false }, ...(listOptions?.subscribe ? { subscription: { release: async () => void stub.streams-- } } : {}) };
      },
      ...(options.streaming ? { subscribe: (handler: (update: unknown) => void) => {
            const listener = () => handler({ kind: "upsert" });
            stub.listeners.add(listener);
            return () => void stub.listeners.delete(listener);
          } } : {}),
      ...(options.readOnly
        ? {}
        : {
            async create(createOptions: { source: { projectId?: string }; title?: string; metadata?: Record<string, unknown> }) {
              const project = PROJECTS.find((item) => item.projectId === createOptions.source.projectId)!;
              const id = `wks_new0000000000${++made}`;
              workspaces.push(workspace(id, project, createOptions.title ?? "", { metadata: structuredClone(createOptions.metadata ?? {}), createdAt: now(), status: "idle" }));
              stub.created.workspaces.push({ id, options: structuredClone(createOptions) });
              return { id };
            },
          }),
      ref(id) {
        const target = () => workspaces.find((item) => item.id === id)!;
        return {
          async setMetadata(patch) {
            if (options.metadataDelayMs) await new Promise((done) => setTimeout(done, options.metadataDelayMs));
            if (options.metadataFails) throw new Error("this host has no entityMetadata");
            stub.metadataWrites.push({ id, patch });
            target().metadata = { ...target().metadata, ...structuredClone(patch) };
          },
          ...(options.readOnly
            ? {}
            : {
                async setTitle(title: string | null) {
                  target().title = title;
                  return {};
                },
                async setLabel(name: string, { assigned }: { assigned: boolean }) {
                  const labels = new Set(target().labels ?? []);
                  if (assigned) labels.add(name);
                  else labels.delete(name);
                  target().labels = [...labels];
                  return { labels: [...labels] };
                },
                async archive() {
                  if (options.archiveError) return { archivedAt: null, error: options.archiveError };
                  workspaces.splice(workspaces.indexOf(target()), 1);
                  stub.archived.push(id);
                  return { archivedAt: now(), error: null };
                },
                agents: {
                  async create(createOptions: AgentCreateOptions) {
                    const agentId = `33333333-3333-4333-8333-${String(++made).padStart(12, "0")}`;
                    agents.push(agent(agentId, id, { createdAt: now(), updatedAt: now() }));
                    stub.created.agents.push({ id: agentId, workspaceId: id, options: structuredClone(createOptions) });
                    if (createOptions.prompt) startTurn(agentId, [{ text: createOptions.prompt }]);
                    return { id: agentId };
                  },
                },
              }),
        };
      },
    },
    projects: {
      async list() {
        return { projects: structuredClone(PROJECTS) };
      },
    },
    agents: {
      async list(listOptions?: { page?: { limit: number; cursor?: string }; subscribe?: object; includeBackground?: boolean }) {
        pageLimit(listOptions?.page);
        if (listOptions?.subscribe) stub.streams++;
        // Paseo leaves background agents out unless asked.
        return { entries: agents.filter((item) => listOptions?.includeBackground || !item.background).map((item) => ({ agent: structuredClone(item) })), pageInfo: { nextCursor: null, hasMore: false }, ...(listOptions?.subscribe ? { subscription: { release: async () => void stub.streams-- } } : {}) };
      },
      ...(options.streaming ? { subscribe: (handler: (update: unknown) => void) => {
            const listener = () => handler({ kind: "upsert" });
            stub.listeners.add(listener);
            return () => void stub.listeners.delete(listener);
          } } : {}),
      ...(options.noChat || options.readOnly
        ? {}
        : {
            // An agent in a directory (a chat, issue #106): Paseo puts it in that directory's
            // workspace, a background one made for it when there is none.
            async create(startOptions: AgentStartOptions) {
              const agentId = `55555555-5555-4555-8555-${String(++made).padStart(12, "0")}`;
              const workspaceId = `wks_bg${encodeHex(startOptions.cwd)}`;
              const at = now();
              const [provider, ...model] = startOptions.config.provider.split("/");
              agents.push(agent(agentId, workspaceId, { provider: provider!, model: model.join("/") || null, cwd: startOptions.cwd, createdAt: at, updatedAt: at, lastUserMessageAt: null, title: startOptions.title ?? null, metadata: structuredClone(startOptions.metadata ?? {}), background: Boolean(startOptions.background) }));
              stub.created.agents.push({ id: agentId, workspaceId, options: structuredClone(startOptions) });
              return { id: agentId };
            },
          }),
      ref(id) {
        const target = () => agents.find((item) => item.id === id)!;
        return {
          async refresh() {
            const current = agents.find((item) => item.id === id);
            return current ? { agent: structuredClone(current) } : null;
          },
          timeline: {
            async refetch() {
              stub.timelineReads.push(id);
              const entries = structuredClone(timelines[id] ?? []);
              return { entries, hasOlder: false, startCursor: entries.length ? { epoch: "e1", seq: entries[0]!.seqStart } : null };
            },
          },
          ...(options.readOnly
            ? {}
            : {
                async send(text: string, sendOptions: { messageId?: string; activeTurnBehavior?: "queue" | "interrupt" | "steer" } = {}) {
                  const record = { agentId: id, text, ...sendOptions };
                  // Paseo keeps one message per messageId, queued or delivered.
                  if (seen(id, sendOptions.messageId)) return void stub.sends.push({ ...record, delivered: "duplicate" });
                  const busy = target().status === "running" || Boolean(target().activeTurn);
                  if (busy && sendOptions.activeTurnBehavior === "queue" && !options.noQueue) {
                    const queue = queueFor(id);
                    queue.items.push({ id: sendOptions.messageId ?? `m${queue.items.length}`, seq: queue.items.length + 1, enqueuedAt: now(), text });
                    return void stub.sends.push({ ...record, delivered: "queued" });
                  }
                  // Steering joins the running turn as one more user message in it, when the agent can be steered.
                  const turn = target().activeTurn;
                  if (busy && turn && sendOptions.activeTurnBehavior === "steer" && target().capabilities?.supportsActiveTurnSteering) {
                    (timelines[id] ??= []).push(entry(lastSeq(id) + 1, now(), turn.turnId, { type: "user_message", text, messageId: sendOptions.messageId }));
                    return void stub.sends.push({ ...record, delivered: "steered" });
                  }
                  stub.sends.push({ ...record, delivered: busy ? "interrupted" : "turn" });
                  startTurn(id, [{ text, messageId: sendOptions.messageId }]);
                },
              }),
          ...(options.readOnly || options.noQueue
            ? {}
            : {
                queue: {
                  async list() {
                    return structuredClone(queueFor(id));
                  },
                  async withdraw(messageId: string) {
                    const queue = queueFor(id);
                    queue.items = queue.items.filter((item) => item.id !== messageId);
                    return {};
                  },
                  async promote(messageId: string, mode?: string) {
                    const queue = queueFor(id);
                    const item = queue.items.find((entry) => entry.id === messageId);
                    stub.promotes.push({ agentId: id, messageId, ...(mode ? { mode } : {}) });
                    const turn = target().activeTurn;
                    // Steering hands the message to the turn that is running, as one more user message in it.
                    if (item && turn && mode === "steer" && target().capabilities?.supportsActiveTurnSteering) {
                      queue.items = queue.items.filter((entry) => entry !== item);
                      (timelines[id] ??= []).push(entry(lastSeq(id) + 1, now(), turn.turnId, { type: "user_message", text: item.text, messageId: item.id }));
                      return {};
                    }
                    queue.held = false;
                    if (item && !target().activeTurn) {
                      queue.items = queue.items.filter((entry) => entry !== item);
                      startTurn(id, [{ text: item.text, messageId: item.id }]);
                    }
                    return {};
                  },
                },
              }),
          ...(options.readOnly
            ? {}
            : {
                async respondToPermission({ requestId, response }: { requestId: string; response: { behavior: string } }) {
                  const current = target();
                  const pending = current.pendingPermissions ?? [];
                  if (!pending.some((request) => request.id === requestId)) throw new Error(`No permission ${requestId}`);
                  stub.permissionAnswers.push({ agentId: id, requestId, behavior: response.behavior });
                  current.pendingPermissions = pending.filter((request) => request.id !== requestId);
                },
              }),
          ...(options.sdkStop
            ? {
                async stop() {
                  stub.stops.push(id);
                  // A stopped turn just ends, without an answer.
                  const current = target();
                  current.status = "idle";
                  current.activeTurn = null;
                  queueFor(id).held = queueFor(id).items.length > 0;
                },
              }
            : {}),
        };
      },
    },
    providers: {
      async snapshot() {
        return { entries: structuredClone(PROVIDERS) };
      },
    },
  };
  return stub;
}

function encodeHex(text: string): string {
  let hash = 0;
  for (const char of text) hash = (hash * 31 + char.codePointAt(0)!) >>> 0;
  return hash.toString(16).padStart(14, "0");
}

// Paseo refuses a page over 200 entries ("Too big: expected number to be <=200").
function pageLimit(page: { limit: number } | undefined): void {
  if (page && page.limit > 200) throw new Error("Too big: expected number to be <=200");
}
