// The part of the Paseo SDK (`PaseoApi`, handed to every handler as `context.paseo`) that the local
// backend uses, typed here by hand: the plugin also has to compile against the oldest SDK it
// supports, and the calls are feature-detected at run time rather than trusted from the types.
// Field lists are the subset read; Paseo sends more.

export interface LocalWorkspace {
  id: string;
  projectId: string;
  projectDisplayName: string;
  projectRootPath: string;
  workspaceDirectory?: string;
  name: string;
  title?: string | null;
  labels?: string[];
  metadata?: Record<string, unknown>;
  // Paseo's own summary of the workspace's agents: running, needs_input, attention, failed, done.
  status: string;
  createdAt?: string;
  activityAt: string | null;
  lastUserMessageAt?: string | null;
  pinnedAt?: string | null;
  archivingAt?: string | null;
  gitRuntime?: { currentBranch?: string | null } | null;
  githubRuntime?: { pullRequest?: { url: string; state: string; isMerged: boolean } | null } | null;
}

export interface LocalAgent {
  id: string;
  provider: string;
  model: string | null;
  cwd: string;
  workspaceId?: string;
  // initializing, idle, running, error, closed.
  status: string;
  activeTurn?: { turnId: string; startedAt: string | null } | null;
  createdAt: string;
  updatedAt: string;
  lastUserMessageAt: string | null;
  title: string | null;
  lastError?: string;
  archivedAt?: string | null;
}

export interface LocalProject {
  projectId: string;
  projectDisplayName: string;
  projectRootPath: string;
}

export interface ToolDetail {
  type: string;
  command?: string;
  filePath?: string;
  output?: string;
  text?: string;
  label?: string;
  description?: string;
}

export interface TimelineItem {
  type: string;
  text?: string;
  name?: string;
  status?: string;
  detail?: ToolDetail;
  error?: unknown;
  message?: string;
}

export interface TimelineEntry {
  item: TimelineItem;
  timestamp: string;
  seqStart: number;
  seqEnd?: number;
  turnId?: string;
}

export interface TimelinePage {
  entries: TimelineEntry[];
  hasOlder: boolean;
  startCursor: { epoch: string; seq: number } | null;
}

interface PageInfo {
  nextCursor: string | null;
  hasMore: boolean;
}

export interface LocalPaseo {
  workspaces: {
    list(options?: { page?: { limit: number; cursor?: string } }): Promise<{ entries: LocalWorkspace[]; pageInfo: PageInfo }>;
    ref(id: string): { setMetadata(patch: Record<string, unknown>): Promise<void> };
  };
  projects: { list(): Promise<{ projects: LocalProject[] }> };
  agents: {
    list(options?: { page?: { limit: number; cursor?: string } }): Promise<{ entries: { agent: LocalAgent }[]; pageInfo: PageInfo }>;
    ref(id: string): {
      timeline: {
        refetch(options: { direction: "tail" | "before"; cursor?: { epoch: string; seq: number }; limit: number }): Promise<TimelinePage>;
      };
    };
  };
  providers: {
    snapshot(): Promise<{ entries: { provider: string; label: string; enabled?: boolean; status?: string }[] }>;
  };
}

const fn = (value: unknown): boolean => typeof value === "function";

// The calls the read side needs, present on this host's SDK. Null when one is missing (a Paseo too
// old, or a handler run without a context).
export function localPaseo(paseo: unknown): LocalPaseo | null {
  const api = paseo as Partial<Record<"workspaces" | "projects" | "agents" | "providers", Record<string, unknown>>> | null | undefined;
  if (!api) return null;
  const ok = fn(api.workspaces?.list) && fn(api.workspaces?.ref) && fn(api.projects?.list) && fn(api.agents?.list) && fn(api.agents?.ref) && fn(api.providers?.snapshot);
  return ok ? (api as unknown as LocalPaseo) : null;
}

export const NO_LOCAL_API = "This host's Paseo doesn't let plugins read its workspaces and agents; update Paseo to use a local connection";
