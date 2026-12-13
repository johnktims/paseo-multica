// Pure mapping for the local (Paseo) backend, issue #88: Paseo workspaces, agents and agent
// timelines into the shapes the Multica handlers return. A ticket is a workspace, a thread is an
// agent's conversation, a run is one agent turn. No Node or Paseo imports, so it's unit-tested
// against invented records shaped like Paseo's (paseo-model.test.ts).
import type { ActivityEvent, ActivityState, AgentSummary, Comment, IssueCard, Run, RunEntry, Thread, TranscriptEntry } from "../shared/contracts.ts";
import type { LocalAgent, LocalProject, LocalWorkspace, QueueItem, TimelineEntry, TimelineItem } from "./paseo-api.ts";

// The one workspace metadata key the plugin owns. Everything a ticket has and a workspace doesn't
// lives under it: the key ("WEB-3"), and fields set by hand.
export const TICKET_META = "multica.ticket";

export interface TicketMeta {
  key?: string;
  description?: string;
  priority?: string;
  status?: string;
  dueDate?: string;
  startDate?: string;
  // The agent the ticket is assigned to (its newest assignment), "none" once unassigned. Absent:
  // the workspace's oldest agent.
  assignee?: string;
  // The draft this workspace was started from, so links to the draft's id still open it.
  draftId?: string;
}

// The plugin's metadata object as stored, for writes that change one field and keep the rest.
export function rawMeta(workspace: Pick<LocalWorkspace, "metadata">): Record<string, unknown> {
  const raw = workspace.metadata?.[TICKET_META];
  return raw && typeof raw === "object" && !Array.isArray(raw) ? { ...(raw as Record<string, unknown>) } : {};
}

// Notes: comments on a ticket that no agent reads (it has none), kept in its metadata.
export interface NoteRecord {
  id: string;
  text: string;
  at: string;
  parentId: string | null;
  // An agent that wrote it through the plugin's agent tools; absent: you.
  author?: string;
}

export function notesOf(meta: Record<string, unknown>): NoteRecord[] {
  const raw = meta.notes;
  if (!Array.isArray(raw)) return [];
  return raw.filter((note): note is NoteRecord => Boolean(note) && typeof note.id === "string" && typeof note.text === "string" && typeof note.at === "string").map((note) => ({ ...note, parentId: typeof note.parentId === "string" ? note.parentId : null, ...(typeof note.author === "string" ? { author: note.author } : {}) }));
}

// Notes as threads: each top-level note is a root, the notes replying to it its replies.
export function noteThreads(notes: readonly NoteRecord[]): Thread[] {
  const roots = notes.filter((note) => !note.parentId || !notes.some((other) => other.id === note.parentId));
  const comment = (note: NoteRecord): Comment => ({ id: note.id, authorName: note.author ?? YOU, authorIsAgent: Boolean(note.author), content: note.text, createdAt: note.at, ...(note.author ? {} : { mine: true }) });
  return roots.map((root) => ({ root: comment(root), replies: notes.filter((note) => note.parentId === root.id).map(comment) }));
}

const PRIORITIES = new Set(["none", "urgent", "high", "medium", "low"]);

export function ticketMeta(workspace: Pick<LocalWorkspace, "metadata">): TicketMeta {
  const raw = workspace.metadata?.[TICKET_META];
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return {};
  const value = raw as Record<string, unknown>;
  const text = (key: string) => (typeof value[key] === "string" && (value[key] as string).trim() ? (value[key] as string) : undefined);
  const priority = text("priority");
  const status = text("status");
  return {
    ...(text("key") && KEY_PATTERN.test(text("key")!) ? { key: text("key") } : {}),
    ...(text("description") ? { description: text("description") } : {}),
    ...(priority && PRIORITIES.has(priority) ? { priority } : {}),
    ...(status && STATUS_BY_KEY.has(status) ? { status } : {}),
    ...(text("dueDate") ? { dueDate: text("dueDate") } : {}),
    ...(text("startDate") ? { startDate: text("startDate") } : {}),
    ...(text("assignee") ? { assignee: text("assignee") } : {}),
    ...(text("draftId") ? { draftId: text("draftId") } : {}),
  };
}

// ---- Ids ----

// Paseo ids ("wks_0e2c…", "prj_…") have underscores, which the RPC contracts refuse in a record id.
// The local backend finds records by matching the encoded form, so it never has to decode one.
export function encodeId(raw: string): string {
  const id = raw.replace(/[^A-Za-z0-9-]/g, "-");
  return /^[A-Za-z0-9]/.test(id) ? id : `x${id}`;
}

export const runId = (agentId: string, firstSeq: number) => `${encodeId(agentId)}-t${firstSeq}`;
export const commentId = (agentId: string, seq: number) => `${encodeId(agentId)}-c${seq}`;
// A message the plugin sent carries the outbox entry's key as its messageId ("paseo-…"): its comment
// id comes from that, so it is the same while it waits in the queue and once the agent has it.
export const MESSAGE_PREFIX = "paseo-";
export const messageCommentId = (agentId: string, messageId: string) => `${encodeId(agentId)}-${encodeId(messageId)}`;
export const queuedRunId = (agentId: string, seq: number) => `${encodeId(agentId)}-q${seq}`;

export function userCommentId(agentId: string, entry: Pick<TimelineEntry, "seqStart" | "item">): string {
  const messageId = entry.item.messageId;
  return messageId?.startsWith(MESSAGE_PREFIX) ? messageCommentId(agentId, messageId) : commentId(agentId, entry.seqStart);
}

// The agent and first timeline seq a run id names.
export function parseRunId(id: string): { agent: string; seq: number; queued: boolean } | null {
  const match = /^(.+)-([tq])(\d+)$/.exec(id);
  return match ? { agent: match[1]!, seq: Number(match[3]), queued: match[2] === "q" } : null;
}

// ---- Keys ----

export const KEY_PATTERN = /^[A-Z][A-Z0-9]{0,5}-\d+$/;

function words(name: string): string[] {
  return name
    .replace(/([a-z])([A-Z])/g, "$1 $2")
    .split(/[^A-Za-z0-9]+/)
    .filter(Boolean);
}

// Candidate key prefixes for a project, best first: "lumen-web" → LW, LUM, LUME, LW2…
export function prefixCandidates(projectName: string): string[] {
  const parts = words(projectName).map((part) => part.toUpperCase());
  const letters = parts.join("").replace(/^[0-9]+/, "");
  if (!letters) return ["TIX", ...Array.from({ length: 8 }, (_, i) => `TIX${i + 2}`)];
  const initials = parts.length > 1 ? parts.map((part) => part[0]).join("").replace(/^[0-9]+/, "").slice(0, 4) : "";
  const first = (parts.find((part) => /^[A-Z]/.test(part)) ?? letters).replace(/[^A-Z0-9]/g, "");
  const base = [initials, first.slice(0, 3), first.slice(0, 4), letters.slice(0, 5)].filter((prefix) => prefix.length >= 2);
  const unique = [...new Set(base.length ? base : [letters.slice(0, 3).padEnd(2, "X")])];
  return [...unique, ...Array.from({ length: 8 }, (_, i) => `${unique[0]}${i + 2}`)];
}

// Keys for the workspaces that have none yet, oldest first, so a ticket's key never changes once
// given: a project keeps the prefix its first key used, a new project takes the first prefix no
// other project uses, and numbers go on from the highest one the prefix has.
export function assignKeys(workspaces: readonly LocalWorkspace[]): Map<string, string> {
  const prefixOf = new Map<string, string>(); // project id → prefix
  const owner = new Map<string, string>(); // prefix → project id
  const highest = new Map<string, number>(); // prefix → number
  for (const workspace of workspaces) {
    const key = ticketMeta(workspace).key;
    if (!key) continue;
    const [prefix, number] = splitKey(key);
    if (!owner.has(prefix)) owner.set(prefix, workspace.projectId);
    if (!prefixOf.has(workspace.projectId) && owner.get(prefix) === workspace.projectId) prefixOf.set(workspace.projectId, prefix);
    highest.set(prefix, Math.max(highest.get(prefix) ?? 0, number));
  }
  const assigned = new Map<string, string>();
  const unkeyed = workspaces.filter((workspace) => !ticketMeta(workspace).key).sort((a, b) => (a.createdAt ?? "").localeCompare(b.createdAt ?? "") || a.id.localeCompare(b.id));
  for (const workspace of unkeyed) {
    let prefix = prefixOf.get(workspace.projectId);
    if (!prefix) {
      prefix = prefixCandidates(workspace.projectDisplayName).find((candidate) => !owner.has(candidate)) ?? spare(owner);
      prefixOf.set(workspace.projectId, prefix);
      owner.set(prefix, workspace.projectId);
    }
    const number = (highest.get(prefix) ?? 0) + 1;
    highest.set(prefix, number);
    assigned.set(workspace.id, `${prefix}-${number}`);
  }
  return assigned;
}

function spare(owner: ReadonlyMap<string, string>): string {
  let n = 1;
  while (owner.has(`T${n}`)) n++;
  return `T${n}`;
}

function splitKey(key: string): [string, number] {
  const at = key.lastIndexOf("-");
  return [key.slice(0, at), Number(key.slice(at + 1))];
}

// ---- Status ----

export const STATUSES = [
  { key: "backlog", name: "Backlog", category: "backlog", position: 0 },
  { key: "todo", name: "Todo", category: "todo", position: 1 },
  { key: "in_progress", name: "In Progress", category: "in_progress", position: 2 },
  { key: "in_review", name: "In Review", category: "in_review", position: 3 },
  { key: "blocked", name: "Blocked", category: "blocked", position: 4 },
  { key: "done", name: "Done", category: "done", position: 5 },
  { key: "cancelled", name: "Cancelled", category: "cancelled", position: 6 },
] as const;

const STATUS_BY_KEY = new Map<string, (typeof STATUSES)[number]>(STATUSES.map((status) => [status.key, status]));

const isWaiting = (agent: Pick<LocalAgent, "pendingPermissions">) => (agent.pendingPermissions?.length ?? 0) > 0;
// An agent waiting on a permission is mid-turn, whatever its status says.
const isRunning = (agent: Pick<LocalAgent, "status" | "activeTurn" | "pendingPermissions">) => agent.status === "running" || agent.status === "initializing" || Boolean(agent.activeTurn) || isWaiting(agent);

// What an agent is doing, for the ticket's activity (issue #96): waiting on you (a pending
// permission) wins over running, which wins over starting up (queued). Null when idle.
export function agentActivityState(agent: Pick<LocalAgent, "status" | "activeTurn" | "pendingPermissions">): ActivityState | null {
  if (isWaiting(agent)) return "waiting";
  if (!isRunning(agent)) return null;
  return agent.status === "initializing" ? "queued" : "running";
}

// The ticket's activity across its agents: the one most in need of you (waiting, then running,
// then queued); the newest agent among equals.
export function ticketActivity(agents: readonly LocalAgent[], providerLabels: ReadonlyMap<string, string>): NonNullable<IssueCard["activity"]> | null {
  const RANK: Record<ActivityState, number> = { waiting: 0, running: 1, queued: 2 };
  let best: { agent: LocalAgent; state: ActivityState } | null = null;
  for (const agent of agents) {
    const state = agentActivityState(agent);
    if (state && (!best || RANK[state] <= RANK[best.state])) best = { agent, state };
  }
  return best ? { state: best.state, agentId: best.agent.provider, agentName: providerName(best.agent.provider, providerLabels) } : null;
}

// A status set by hand wins. Otherwise: archived or its pull request merged → Done; an agent
// working → In Progress; an agent that has finished a turn → In Review (it needs you); no agent,
// or none prompted yet → Todo.
export function deriveStatus(workspace: Pick<LocalWorkspace, "metadata" | "archivingAt" | "githubRuntime">, agents: readonly Pick<LocalAgent, "status" | "activeTurn" | "lastUserMessageAt" | "pendingPermissions">[]): (typeof STATUSES)[number] {
  const manual = ticketMeta(workspace).status;
  if (manual) return STATUS_BY_KEY.get(manual)!;
  if (workspace.archivingAt || workspace.githubRuntime?.pullRequest?.isMerged) return STATUS_BY_KEY.get("done")!;
  if (agents.some(isRunning)) return STATUS_BY_KEY.get("in_progress")!;
  if (agents.some((agent) => agent.lastUserMessageAt)) return STATUS_BY_KEY.get("in_review")!;
  return STATUS_BY_KEY.get("todo")!;
}

// ---- Agents ----

// The ticket's assignee: the agent it was last assigned to, else its oldest agent; none once
// unassigned.
export function mainAgent<T extends Pick<LocalAgent, "createdAt" | "id">>(agents: readonly T[], assignee?: string): T | null {
  if (assignee === "none") return null;
  const picked = assignee ? agents.find((agent) => agent.id === assignee) : undefined;
  return picked ?? [...agents].sort((a, b) => a.createdAt.localeCompare(b.createdAt))[0] ?? null;
}

// Agents by workspace, oldest first; archived ones left out.
export function agentsByWorkspace(agents: readonly LocalAgent[]): Map<string, LocalAgent[]> {
  const byWorkspace = new Map<string, LocalAgent[]>();
  for (const agent of [...agents].sort((a, b) => a.createdAt.localeCompare(b.createdAt))) {
    if (!agent.workspaceId || agent.archivedAt) continue;
    byWorkspace.set(agent.workspaceId, [...(byWorkspace.get(agent.workspaceId) ?? []), agent]);
  }
  return byWorkspace;
}

// "Claude" for claude; the provider id when Paseo doesn't know a label. Takes an assignee choice
// ("provider/model") too, and names its provider.
export function providerName(provider: string, labels: ReadonlyMap<string, string>): string {
  if (labels.has(provider)) return labels.get(provider)!;
  const slash = provider.indexOf("/");
  return slash > 0 && labels.has(provider.slice(0, slash)) ? labels.get(provider.slice(0, slash))! : provider;
}

interface ProviderModels {
  provider: string;
  label: string;
  available: boolean;
  models: readonly { id: string; label?: string; isDefault?: boolean }[];
}

// The assignee pickers' choices on a local connection: one per available provider and model, grouped
// by provider (its label), the provider's default model first. A provider that lists no models is
// one choice, the bare provider, which starts its default model.
export function agentChoices(providers: readonly ProviderModels[]): { id: string; name: string; group?: string }[] {
  return providers
    .filter((provider) => provider.available)
    .sort((a, b) => a.label.localeCompare(b.label))
    .flatMap((provider) => {
      if (provider.models.length === 0) return [{ id: provider.provider, name: provider.label }];
      const models = [...provider.models].sort((a, b) => Number(Boolean(b.isDefault)) - Number(Boolean(a.isDefault)));
      return models.map((model) => ({ id: `${provider.provider}/${model.id}`, name: model.label?.trim() || model.id, group: provider.label }));
    });
}

// A choice back into its provider and model: "claude/opus" → claude, opus. Model ids may hold a
// slash themselves, so the provider is the longest known prefix.
export function splitChoice(choice: string, providers: readonly Pick<ProviderModels, "provider">[]): { provider: string; model: string | null } {
  const known = providers.map((item) => item.provider).filter((id) => choice === id || choice.startsWith(`${id}/`)).sort((a, b) => b.length - a.length)[0];
  if (known) return { provider: known, model: choice.length > known.length ? choice.slice(known.length + 1) : null };
  const slash = choice.indexOf("/");
  return slash > 0 ? { provider: choice.slice(0, slash), model: choice.slice(slash + 1) } : { provider: choice, model: null };
}

// The assignee id a ticket's agent goes by: the choice it was started from, so the picker shows it.
export function assigneeIdOf(agent: Pick<LocalAgent, "provider" | "model">): string {
  return agent.model ? `${agent.provider}/${agent.model}` : agent.provider;
}

// ---- Labels ----

// Paseo labels are names only; each gets a steady colour from its name. These are label data like
// Multica's own label colours, not UI colours.
const LABEL_COLORS = ["#ef4444", "#f59e0b", "#22c55e", "#0ea5e9", "#a855f7", "#ec4899", "#14b8a6", "#6366f1"];

export function labelOf(name: string): { id: string; name: string; color: string } {
  let hash = 0;
  for (const char of name) hash = (hash * 31 + char.codePointAt(0)!) >>> 0;
  const slug = name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "");
  return { id: `label-${slug || hash.toString(36)}`, name, color: LABEL_COLORS[hash % LABEL_COLORS.length]! };
}

// ---- Cards ----

export interface CardContext {
  key: string;
  agents: readonly LocalAgent[];
  providerLabels: ReadonlyMap<string, string>;
  projects: ReadonlyMap<string, LocalProject>;
}

function latest(...times: (string | null | undefined)[]): string | null {
  return times.filter((time): time is string => Boolean(time)).sort().at(-1) ?? null;
}

export function lastActivity(workspace: LocalWorkspace, agents: readonly LocalAgent[]): string | null {
  return latest(workspace.activityAt, workspace.lastUserMessageAt, workspace.createdAt, ...agents.map((agent) => agent.lastUserMessageAt), ...agents.map((agent) => agent.updatedAt));
}

export function toCard(workspace: LocalWorkspace, context: CardContext): IssueCard {
  const meta = ticketMeta(workspace);
  const status = deriveStatus(workspace, context.agents);
  const main = mainAgent(context.agents, meta.assignee);
  const project = context.projects.get(workspace.projectId);
  const activity = ticketActivity(context.agents, context.providerLabels);
  const at = lastActivity(workspace, context.agents);
  return {
    id: encodeId(workspace.id),
    identifier: context.key,
    title: workspace.title?.trim() || workspace.name,
    statusCategory: status.category,
    statusName: status.name,
    statusKey: status.key,
    priority: meta.priority ?? "none",
    assigneeName: main ? providerName(main.provider, context.providerLabels) : null,
    assigneeId: main ? assigneeIdOf(main) : null,
    assigneeType: main ? "agent" : null,
    creatorId: null,
    blockedCount: 0,
    projectId: encodeId(workspace.projectId),
    lastActivityAt: at,
    active: Boolean(activity),
    ...(activity ? { activity } : {}),
    projectName: project?.projectDisplayName ?? workspace.projectDisplayName,
    projectIcon: null,
    labels: (workspace.labels ?? []).map(labelOf),
    updatedAt: at,
  };
}

// ---- Timelines: turns, threads, runs ----

export interface Turn {
  firstSeq: number;
  entries: TimelineEntry[];
}

// Entries in seq order, split into turns: a new turn id starts one, and so does a user message
// that doesn't share the turn id of the turn before it. Messages queued behind a turn reach the
// agent together, as several user messages in one turn. Entries without a turn id (Paseo's own
// error notes) belong to the turn before them.
export function splitTurns(entries: readonly TimelineEntry[]): Turn[] {
  const turns: Turn[] = [];
  let current: Turn | null = null;
  let currentId: string | undefined;
  let answered = false;
  for (const entry of [...entries].sort((a, b) => a.seqStart - b.seqStart)) {
    const sameTurn = entry.turnId !== undefined && entry.turnId === currentId;
    const startsTurn = (entry.item.type === "user_message" && (!sameTurn || answered)) || (entry.turnId !== undefined && currentId !== undefined && entry.turnId !== currentId);
    if (!current || startsTurn) {
      current = { firstSeq: entry.seqStart, entries: [] };
      turns.push(current);
      currentId = entry.turnId;
      answered = false;
    }
    if (entry.turnId !== undefined) currentId = entry.turnId;
    if (entry.item.type !== "user_message") answered = true;
    current.entries.push(entry);
  }
  return turns;
}

const SYSTEM_ERROR = /^\[System Error\]\s*/;

// What a failed turn said went wrong (an error item, or Paseo's "[System Error]" note), else null.
export function failureOf(turn: Turn): string | null {
  for (const entry of turn.entries) {
    if (entry.item.type === "error") return entry.item.message ?? "Failed";
    if (entry.item.type === "assistant_message" && SYSTEM_ERROR.test(entry.item.text ?? "")) return (entry.item.text ?? "").replace(SYSTEM_ERROR, "");
  }
  return null;
}

// The turn's last assistant message: what the agent answered.
export function finalMessage(turn: Turn): TimelineEntry | null {
  return turn.entries.filter((entry) => entry.item.type === "assistant_message" && entry.item.text?.trim()).at(-1) ?? null;
}

// running, completed, failed or cancelled (a turn that stopped without answering).
export function turnStatus(turn: Turn, agent: Pick<LocalAgent, "status" | "activeTurn" | "pendingPermissions">, isLast: boolean): string {
  if (isLast && isRunning(agent)) return agent.status === "initializing" ? "queued" : "running";
  if (failureOf(turn) !== null) return "failed";
  return finalMessage(turn) ? "completed" : "cancelled";
}

const ONE_LINE = 200;

function oneLine(text: string, limit = ONE_LINE): string {
  const line = text.replace(/\s+/g, " ").trim();
  return line.length > limit ? `${line.slice(0, limit - 1)}…` : line;
}

function toolSubject(item: TimelineItem): string {
  const detail = item.detail;
  return detail?.command ?? detail?.filePath ?? detail?.description ?? detail?.label ?? detail?.text ?? item.name ?? "";
}

// One line for a running turn: the tool call it is on, or what it last said.
export function latestStep(turn: Turn): string | null {
  for (const entry of [...turn.entries].reverse()) {
    if (entry.item.type === "tool_call") return oneLine(toolSubject(entry.item) || entry.item.name || "Working");
    if ((entry.item.type === "assistant_message" || entry.item.type === "reasoning") && entry.item.text?.trim()) return oneLine(entry.item.text);
  }
  return null;
}

const RESULT_LIMIT = 2_000;

// A run's transcript: what the agent said and thought, its tool calls and their output.
export function toTranscript(turn: Turn): TranscriptEntry[] {
  return turn.entries.flatMap((entry): TranscriptEntry[] => {
    const item = entry.item;
    if (item.type === "assistant_message" || item.type === "reasoning") return item.text?.trim() ? [{ seq: entry.seqStart, kind: "text", tool: null, text: item.text.replace(SYSTEM_ERROR, "") }] : [];
    if (item.type === "error") return [{ seq: entry.seqStart, kind: "result", tool: null, text: item.message ?? "Failed" }];
    if (item.type !== "tool_call") return [];
    const call: TranscriptEntry = { seq: entry.seqStart, kind: "tool", tool: item.name ?? null, text: toolSubject(item) };
    const output = item.detail?.output;
    if (!output) return [call];
    return [call, { seq: entry.seqStart + 0.5, kind: "result", tool: item.name ?? null, text: output.length > RESULT_LIMIT ? `${output.slice(0, RESULT_LIMIT)}\n…` : output }];
  });
}

export const YOU = "You";

// One thread per agent: its first prompt is the root; each later prompt and each turn's answer
// are the replies, oldest first.
// Messages still waiting in the agent's queue follow, as your comments.
export function toThread(agent: LocalAgent, turns: readonly Turn[], agentName: string, queued: readonly QueueItem[] = []): Thread | null {
  const comments: Comment[] = [];
  for (const turn of turns) {
    for (const prompt of turn.entries.filter((entry) => entry.item.type === "user_message")) {
      comments.push({ id: userCommentId(agent.id, prompt), authorName: YOU, authorIsAgent: false, content: prompt.item.text ?? "", createdAt: prompt.timestamp, mine: true });
    }
    const answer = finalMessage(turn);
    if (answer) comments.push({ id: commentId(agent.id, answer.seqStart), authorName: agentName, authorIsAgent: true, content: (answer.item.text ?? "").replace(SYSTEM_ERROR, ""), createdAt: answer.timestamp });
  }
  const seen = new Set(comments.map((comment) => comment.id));
  for (const item of queued) {
    const id = queuedCommentId(agent.id, item);
    if (!seen.has(id)) comments.push({ id, authorName: YOU, authorIsAgent: false, content: item.text, createdAt: item.enqueuedAt, mine: true });
  }
  const [root, ...replies] = comments;
  return root ? { root, replies } : null;
}

// Whether a running turn can take a message (issue #188): Paseo 0.21.1+ says so on the agent
// (`capabilities.supportsActiveTurnSteering`, what its own composer's Send now reads). An older
// Paseo doesn't, and promoting a message there replaces a turn that can't be steered, so no.
export function canSteer(agent: Pick<LocalAgent, "capabilities">): boolean {
  return agent.capabilities?.supportsActiveTurnSteering === true;
}

export const queuedCommentId = (agentId: string, item: Pick<QueueItem, "id" | "seq">) => (item.id.startsWith(MESSAGE_PREFIX) ? messageCommentId(agentId, item.id) : `${encodeId(agentId)}-w${item.seq}`);

// Every turn of one agent as a run, oldest first, then one queued run per message waiting in its
// queue (each starts a turn once the current one ends, like a Multica comment's queued run).
export function toRunEntries(agent: LocalAgent, turns: readonly Turn[], agentName: string, queued: readonly QueueItem[] = []): RunEntry[] {
  const waiting: RunEntry[] = queued.map((item) => ({
    id: queuedRunId(agent.id, item.seq),
    agentName,
    status: "queued",
    trigger: `Comment by ${YOU}`,
    createdAt: item.enqueuedAt,
    startedAt: null,
    completedAt: null,
    tokens: null,
    latestStep: null,
    triggerCommentId: queuedCommentId(agent.id, item),
  }));
  return [...turnEntries(agent, turns, agentName), ...waiting];
}

function turnEntries(agent: LocalAgent, turns: readonly Turn[], agentName: string): RunEntry[] {
  return turns.map((turn, index) => {
    const status = turnStatus(turn, agent, index === turns.length - 1);
    const prompts = turn.entries.filter((entry) => entry.item.type === "user_message");
    // Several queued messages in one turn: the newest names the run, as Multica's merged replies do.
    const prompt = prompts.at(-1);
    const first = turn.entries[0]!;
    const last = turn.entries.at(-1)!;
    const active = status === "running" || status === "queued";
    return {
      id: runId(agent.id, turn.firstSeq),
      agentName,
      status,
      trigger: index === 0 ? "Initial run" : prompt ? `Comment by ${YOU}` : "Run",
      createdAt: first.timestamp,
      startedAt: first.timestamp,
      completedAt: active ? null : last.timestamp,
      tokens: null,
      latestStep: active ? latestStep(turn) : null,
      triggerCommentId: prompt ? userCommentId(agent.id, prompt) : null,
      ...(status === "running" && canSteer(agent) ? { canSupplement: true } : {}),
    };
  });
}

// The agents view's and the ticket header's run rows.
export function toRun(entry: RunEntry, issue: { id: string; identifier: string; title: string }): Run {
  return { id: entry.id, agentName: entry.agentName, status: entry.status, issueId: issue.id, issueIdentifier: issue.identifier, issueTitle: issue.title, startedAt: entry.startedAt, summary: entry.trigger };
}

// A draft has no workspace yet, so it says "created the ticket".
export function createdEvent(workspace: LocalWorkspace, draft = false): ActivityEvent[] {
  const text = draft ? "created the ticket" : "created the workspace";
  return workspace.createdAt ? [{ id: `created-${encodeId(workspace.id)}`, action: "created", actorName: YOU, actorIsAgent: false, at: workspace.createdAt, text }] : [];
}

// The agents view: one row per provider that has agents here or is available.
export function agentSummaries(providers: readonly ProviderModels[], agents: readonly LocalAgent[], runsFor: (agent: LocalAgent) => Run[]): AgentSummary[] {
  // Every choice the pickers offer, then any provider and model in use that they don't (a provider
  // since turned off, or a model it no longer lists).
  const rows = new Map<string, { name: string; group: string; online: boolean }>();
  for (const choice of agentChoices(providers)) rows.set(choice.id, { name: choice.name, group: choice.group ?? choice.name, online: true });
  for (const agent of agents) {
    const id = assigneeIdOf(agent);
    if (rows.has(id)) continue;
    const provider = providers.find((item) => item.provider === agent.provider);
    const label = provider?.label ?? agent.provider;
    const model = agent.model ? provider?.models.find((item) => item.id === agent.model) : undefined;
    rows.set(id, { name: agent.model ? model?.label?.trim() || agent.model : label, group: label, online: provider?.available ?? false });
  }
  return [...rows].map(([id, row]) => {
    const mine = agents.filter((agent) => assigneeIdOf(agent) === id);
    const runs = mine.flatMap(runsFor);
    const newestFirst = [...runs].sort((a, b) => (b.startedAt ?? "").localeCompare(a.startedAt ?? ""));
    const activeRuns = newestFirst.filter((run) => run.status === "running" || run.status === "queued");
    return {
      id,
      name: row.name,
      group: row.group,
      runtimeOnline: row.online,
      working: activeRuns.length > 0,
      waiting: mine.some((agent) => agentActivityState(agent) === "waiting"),
      activeRuns,
      lastRun: newestFirst.find((run) => !activeRuns.includes(run)) ?? null,
    };
  });
}

// ---- Search ----

export interface SearchDoc {
  workspace: LocalWorkspace;
  key: string;
  comments: readonly string[];
}

// Title, key or number first, then description, then the conversation; each hit says where it
// matched and shows the text around it.
export function matchTicket(doc: SearchDoc, query: string): { source: "title" | "description" | "comment"; snippet: string | null } | null {
  const needle = query.trim().toLowerCase();
  if (!needle) return null;
  const title = (doc.workspace.title?.trim() || doc.workspace.name).toLowerCase();
  const number = doc.key.slice(doc.key.lastIndexOf("-") + 1);
  if (title.includes(needle) || doc.key.toLowerCase() === needle || number === needle) return { source: "title", snippet: null };
  const description = ticketMeta(doc.workspace).description;
  if (description?.toLowerCase().includes(needle)) return { source: "description", snippet: snippetAround(description, needle) };
  const comment = doc.comments.find((text) => text.toLowerCase().includes(needle));
  return comment ? { source: "comment", snippet: snippetAround(comment, needle) } : null;
}

export function snippetAround(text: string, needle: string, radius = 60): string {
  const flat = text.replace(/\s+/g, " ");
  const at = flat.toLowerCase().indexOf(needle.toLowerCase());
  if (at < 0) return oneLine(flat, radius * 2);
  const start = Math.max(0, at - radius);
  const end = Math.min(flat.length, at + needle.length + radius);
  return `${start > 0 ? "…" : ""}${flat.slice(start, end).trim()}${end < flat.length ? "…" : ""}`;
}
