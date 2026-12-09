// Invented Paseo records in the shapes a 0.20 daemon sends them (workspaces.list, agents.list,
// projects.list, providers.snapshot and agent timelines), for the local backend's tests, and a
// stub of the SDK calls the backend makes. Nothing here comes from a real host.
import type { LocalAgent, LocalPaseo, LocalProject, LocalWorkspace, TimelineEntry } from "./paseo-api.ts";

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
  { provider: "fake-agent", label: "Fake agent", enabled: true, status: "available" },
];

export interface StubPaseo extends LocalPaseo {
  metadataWrites: { id: string; patch: Record<string, unknown> }[];
  timelineReads: string[];
}

// The SDK calls the local backend makes, answered from copies of the records above.
export function stubPaseo(options: { workspaces?: LocalWorkspace[]; agents?: LocalAgent[]; metadataFails?: boolean; metadataDelayMs?: number; newestFirst?: boolean } = {}): StubPaseo {
  const workspaces: LocalWorkspace[] = structuredClone(options.workspaces ?? WORKSPACES);
  const agents: LocalAgent[] = structuredClone(options.agents ?? AGENTS);
  const stub: StubPaseo = {
    metadataWrites: [],
    timelineReads: [],
    workspaces: {
      async list() {
        const entries = structuredClone(workspaces);
        return { entries: options.newestFirst ? entries.reverse() : entries, pageInfo: { nextCursor: null, hasMore: false } };
      },
      ref(id) {
        return {
          async setMetadata(patch) {
            if (options.metadataDelayMs) await new Promise((done) => setTimeout(done, options.metadataDelayMs));
            if (options.metadataFails) throw new Error("this host has no entityMetadata");
            stub.metadataWrites.push({ id, patch });
            const target = workspaces.find((item) => item.id === id)!;
            target.metadata = { ...target.metadata, ...patch };
          },
        };
      },
    },
    projects: {
      async list() {
        return { projects: structuredClone(PROJECTS) };
      },
    },
    agents: {
      async list() {
        return { entries: agents.map((item) => ({ agent: structuredClone(item) })), pageInfo: { nextCursor: null, hasMore: false } };
      },
      ref(id) {
        return {
          timeline: {
            async refetch() {
              stub.timelineReads.push(id);
              const entries = structuredClone(TIMELINES[id] ?? []);
              return { entries, hasOlder: false, startCursor: entries.length ? { epoch: "e1", seq: entries[0]!.seqStart } : null };
            },
          },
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
