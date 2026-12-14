// The part of the Paseo SDK (`PaseoApi`, handed to every handler as `context.paseo`) that the local
// backend uses, typed here by hand: the plugin also has to compile against the oldest SDK it
// supports, and the calls are feature-detected at run time rather than trusted from the types.
// Field lists are the subset read; Paseo sends more.
import type { PermissionRequest } from "./local-inbox.ts";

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
  // A background workspace (a chat's scratch folder, issue #106) isn't a ticket.
  background?: boolean;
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
  // What the agent is waiting on you for (Paseo's AgentPermissionRequest; the fields read).
  pendingPermissions?: PermissionRequest[] | null;
  attentionTimestamp?: string | null;
  // Data plugins stored on the agent (a chat's "multica.chat", issue #106), and whether it is a
  // background agent (hidden from Paseo's default lists, tabs and notifications).
  metadata?: Record<string, unknown> | null;
  background?: boolean;
  // What the agent's session can do (the fields read). `supportsActiveTurnSteering`: Paseo 0.21.1+.
  capabilities?: { supportsActiveTurnSteering?: boolean } | null;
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
  // A user message's id: the messageId it was sent with.
  messageId?: string;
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

// A message waiting in an agent's queue (Paseo 0.20+): sent with activeTurnBehavior "queue" while a
// turn ran. Its id is the messageId it was sent with.
export interface QueueItem {
  id: string;
  seq: number;
  enqueuedAt: string;
  text: string;
  held?: boolean;
  state?: string;
}

export interface AgentQueue {
  list(): Promise<{ held?: boolean; items: QueueItem[] }>;
  withdraw(messageId: string): Promise<unknown>;
  promote(messageId: string, activeTurnBehavior: "interrupt" | "steer"): Promise<unknown>;
}

export interface AgentCreateOptions {
  config: { provider: string };
  prompt?: string;
  title?: string;
  metadata?: Record<string, unknown>;
}

export interface WorkspaceHandle {
  setMetadata(patch: Record<string, unknown>): Promise<void>;
  // The writes below are feature-detected (writeSupport()); the read side never calls them.
  setTitle?(title: string | null): Promise<unknown>;
  setLabel?(name: string, options: { assigned: boolean }): Promise<{ labels: string[] }>;
  archive?(): Promise<{ archivedAt: string | null; error: string | null }>;
  agents?: { create(options: AgentCreateOptions): Promise<{ id: string }> };
}

export interface PermissionResponse {
  behavior: "allow" | "deny";
  message?: string;
}

export interface AgentHandle {
  timeline: {
    refetch(options: { direction: "tail" | "before"; cursor?: { epoch: string; seq: number }; limit: number }): Promise<TimelinePage>;
  };
  send?(text: string, options?: { messageId?: string; activeTurnBehavior?: "queue" | "interrupt" | "steer"; images?: { data: string; mimeType: string }[] }): Promise<void>;
  // Paseo 0.20+ only.
  queue?: AgentQueue;
  respondToPermission?(options: { requestId: string; response: PermissionResponse }): Promise<void>;
  // The agent as Paseo has it now (feature-detected).
  refresh?(): Promise<{ agent: LocalAgent } | null>;
}

// An agent started outside a workspace the plugin made (a chat, issue #106): Paseo puts it in the
// workspace of its directory, made for it if there is none (background like the agent).
export interface AgentStartOptions {
  config: { provider: string };
  cwd: string;
  background?: boolean;
  title?: string;
  prompt?: string;
  metadata?: Record<string, unknown>;
}

// Lists that take Paseo's background records too (a chat's agent and its scratch workspace).
type ListOptions = { page?: { limit: number; cursor?: string }; includeBackground?: boolean };

export interface LocalPaseo {
  workspaces: {
    list(options?: ListOptions): Promise<{ entries: LocalWorkspace[]; pageInfo: PageInfo }>;
    ref(id: string): WorkspaceHandle;
    // Live updates (feature-detected, see liveFeed()): listing with `subscribe` asks the daemon to
    // stream changes, which `subscribe` then hears.
    subscribe?(handler: (update: unknown) => void): () => void;
    create?(options: {
      source: { kind: "worktree"; cwd?: string; projectId?: string; action?: "branch-off"; branchName?: string; worktreeSlug?: string } | { kind: "directory"; path: string; projectId?: string };
      title?: string;
      metadata?: Record<string, unknown>;
    }): Promise<{ id: string }>;
  };
  projects: { list(): Promise<{ projects: LocalProject[] }> };
  agents: {
    list(options?: ListOptions): Promise<{ entries: { agent: LocalAgent }[]; pageInfo: PageInfo }>;
    ref(id: string): AgentHandle;
    subscribe?(handler: (update: unknown) => void): () => void;
    // Feature-detected (chatSupport()): not on every SDK the plugin runs with.
    create?(options: AgentStartOptions): Promise<{ id: string }>;
  };
  providers: {
    snapshot(): Promise<{ entries: { provider: string; label: string; enabled?: boolean; status?: string; models?: { id: string; label?: string; isDefault?: boolean }[] }[] }>;
    listModels?(provider: string): Promise<{ models?: { id: string; isDefault?: boolean }[] }>;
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

// Whether this host's Paseo lets the plugin write: create workspaces and agents, send to agents,
// set titles, labels and metadata, archive. A read-only answer says what is missing.
export function writeSupport(paseo: LocalPaseo): { ok: true } | { ok: false; reason: string } {
  const api = paseo as unknown as { workspaces: Record<string, unknown>; agents: Record<string, unknown> };
  if (!fn(api.workspaces.create)) return { ok: false, reason: NO_LOCAL_WRITES };
  return { ok: true };
}

// The queue handle of an agent, on a Paseo that has one (0.20+).
export function queueOf(handle: AgentHandle): AgentQueue | null {
  const queue = handle.queue as Partial<AgentQueue> | undefined;
  return queue && fn(queue.list) && fn(queue.withdraw) && fn(queue.promote) ? (queue as AgentQueue) : null;
}

// Whether this host's Paseo can hold the plugin's chats (issue #106): it must start an agent in a
// directory of the plugin's choosing (agents.create, with metadata and as a background agent) and
// send to it. A Paseo without them answers the chat list with this reason.
export function chatSupport(paseo: LocalPaseo): { ok: true } | { ok: false; reason: string } {
  const api = paseo as unknown as { agents: Record<string, unknown> };
  if (!fn(api.agents.create)) return { ok: false, reason: NO_LOCAL_CHATS };
  return { ok: true };
}

export const NO_LOCAL_CHATS = "This host's Paseo doesn't let plugins start an agent outside a workspace; update Paseo to chat on a local connection";

export const NO_LOCAL_WRITES = "This host's Paseo doesn't let plugins create workspaces; update Paseo to change tickets on a local connection";

export const NO_LOCAL_API = "This host's Paseo doesn't let plugins read its workspaces and agents; update Paseo to use a local connection";

// The streams the live updates of a local connection listen to: agent and workspace changes, on a
// Paseo whose SDK has them (0.20+). Null when it doesn't, and the subscriber polls instead.
export interface LiveFeed {
  // Asks the daemon to stream; resolves once it does. `release` stops it again.
  start(): Promise<{ release(): void }>;
  listen(onChange: () => void): () => void;
}

interface Streamable {
  list(options: { page: { limit: number }; subscribe: Record<string, never> }): Promise<{ subscription?: { release(): Promise<void> } }>;
  subscribe(handler: (update: unknown) => void): () => void;
}

export function liveFeed(paseo: LocalPaseo): LiveFeed | null {
  const parts = [paseo.agents, paseo.workspaces] as unknown as Partial<Streamable>[];
  if (!parts.every((part) => fn(part.subscribe) && fn(part.list))) return null;
  const streams = parts as Streamable[];
  return {
    async start() {
      const lists = await Promise.all(streams.map((part) => part.list({ page: { limit: 1 }, subscribe: {} })));
      return { release: () => lists.forEach((list) => void list.subscription?.release().catch(() => {})) };
    },
    listen(onChange) {
      const stops = streams.map((part) => part.subscribe(() => onChange()));
      return () => stops.forEach((stop) => stop());
    },
  };
}
