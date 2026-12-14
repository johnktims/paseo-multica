// What a local (Paseo) connection keeps outside Paseo (issue #89), in one small JSON file in the
// plugin's data directory:
//   - drafts: tickets with no workspace yet (created without an agent). Assigning one creates its
//     workspace and moves its fields into the workspace's metadata, keeping its key.
//   - pinnedProjects: favorite projects.
//   - archived: tickets whose workspace the plugin archived. Paseo can't list archived workspaces,
//     so their fields are remembered here to keep them on the board (Done) and in search.
//   - inbox: per ticket, the event it was marked read, archived or snoozed on (local-inbox.ts). Kept
//     here rather than in each workspace's metadata so a bulk action is one atomic write and marking
//     a row read doesn't count as a change to the ticket.
//   - chats (issue #106): per chat (its agent's id), how far it was read, whether it is archived,
//     and the messages waiting for their own turn (local-chat.ts). The conversation itself is the
//     agent's, in Paseo.
// The SDK gives plugins no data directory, so it lives under the daemon's home, beside the plugins
// Paseo keeps there: $PASEO_HOME/plugin-data/multica/local.json (PASEO_MULTICA_DATA overrides the
// directory, for tests). Writes go one at a time and replace the file atomically.
import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import { dirname, isAbsolute, join } from "node:path";
import type { InboxMark } from "./local-inbox.ts";

export interface Note {
  id: string;
  text: string;
  at: string;
  parentId: string | null;
}

export interface Draft {
  id: string;
  key: string;
  projectId: string;
  title: string;
  description?: string;
  priority?: string;
  status?: string;
  dueDate?: string;
  startDate?: string;
  labels: string[];
  // An agent picked while the draft is in Backlog: it starts when the draft leaves Backlog.
  assignee?: string | null;
  notes: Note[];
  createdAt: string;
  updatedAt: string;
}

export interface ArchivedTicket {
  workspaceId: string;
  projectId: string;
  projectDisplayName: string;
  projectRootPath: string;
  title: string;
  labels: string[];
  // The workspace's metadata under the plugin's key when it was archived (key, fields, notes).
  meta: Record<string, unknown>;
  assigneeName: string | null;
  assigneeId: string | null;
  createdAt: string | null;
  archivedAt: string;
}

// A message sent to a chat while its agent was busy, waiting for a turn of its own (Paseo would fold
// several queued messages into one turn). `id` is the outbox key it was sent with.
export interface PendingMessage {
  id: string;
  text: string;
  at: string;
  // Images staged for it (SWE-1658: server/uploads.ts), sent with it.
  files?: string[];
  // connectionKey() it was sent on: its images are read there when its turn comes.
  connection?: string;
  // Why Paseo refused it (its agent can't take images): it stays, out of the queue, until you
  // edit or discard it.
  failed?: string;
}

export interface ChatRecord {
  agentId: string;
  createdAt: string;
  // The newest agent message's time when the chat was last read: replies after it are unread.
  readThrough?: string;
  archivedAt?: string;
  pending: PendingMessage[];
}

export interface StoreData {
  version: 1;
  drafts: Draft[];
  archived: ArchivedTicket[];
  // Favorite projects (their encoded ids), like Multica's project pins.
  pinnedProjects: string[];
  // Inbox marks by ticket (the encoded workspace id), and by chat (its chat inbox id).
  inbox: Record<string, InboxMark>;
  chats: ChatRecord[];
}

const EMPTY: StoreData = { version: 1, drafts: [], archived: [], pinnedProjects: [], inbox: {}, chats: [] };

function parseChats(raw: unknown): ChatRecord[] {
  if (!Array.isArray(raw)) return [];
  const text = (value: unknown) => (typeof value === "string" && value ? value : undefined);
  return raw.flatMap((item): ChatRecord[] => {
    if (!item || typeof item !== "object" || typeof item.agentId !== "string" || !item.agentId) return [];
    const pending = Array.isArray(item.pending) ? item.pending.filter((entry: unknown): entry is PendingMessage => Boolean(entry) && typeof (entry as PendingMessage).id === "string" && typeof (entry as PendingMessage).text === "string" && typeof (entry as PendingMessage).at === "string") : [];
    const readThrough = text(item.readThrough);
    const archivedAt = text(item.archivedAt);
    return [{ agentId: item.agentId, createdAt: text(item.createdAt) ?? "", ...(readThrough ? { readThrough } : {}), ...(archivedAt ? { archivedAt } : {}), pending }];
  });
}

function parseMarks(raw: unknown): Record<string, InboxMark> {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return {};
  const marks: Record<string, InboxMark> = {};
  for (const [ticket, value] of Object.entries(raw as Record<string, unknown>)) {
    if (!value || typeof value !== "object") continue;
    const item = value as Record<string, unknown>;
    const mark: InboxMark = {};
    if (typeof item.read === "string") mark.read = item.read;
    if (typeof item.archived === "string") mark.archived = item.archived;
    const snoozed = item.snoozed as Record<string, unknown> | undefined;
    if (snoozed && typeof snoozed.event === "string" && typeof snoozed.until === "string") mark.snoozed = { event: snoozed.event, until: snoozed.until };
    if (Object.keys(mark).length) marks[ticket] = mark;
  }
  return marks;
}

export function dataDir(env: NodeJS.ProcessEnv = process.env): string {
  if (env.PASEO_MULTICA_DATA && isAbsolute(env.PASEO_MULTICA_DATA)) return env.PASEO_MULTICA_DATA;
  const home = env.PASEO_HOME && isAbsolute(env.PASEO_HOME) ? env.PASEO_HOME : join(homedir(), ".paseo");
  return join(home, "plugin-data", "multica");
}

export const storePath = (env: NodeJS.ProcessEnv = process.env) => join(dataDir(env), "local.json");

// Keeps what parses: a damaged entry is dropped rather than failing every read.
export function parseStore(text: string): StoreData {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    return structuredClone(EMPTY);
  }
  const value = raw as Partial<StoreData> | null;
  const drafts = Array.isArray(value?.drafts) ? value.drafts.filter((draft) => draft && typeof draft.id === "string" && typeof draft.key === "string" && typeof draft.title === "string" && typeof draft.projectId === "string") : [];
  const archived = Array.isArray(value?.archived) ? value.archived.filter((ticket) => ticket && typeof ticket.workspaceId === "string" && typeof ticket.title === "string") : [];
  const pinned = Array.isArray(value?.pinnedProjects) ? value.pinnedProjects.filter((id): id is string => typeof id === "string") : [];
  return { version: 1, drafts: drafts.map((draft) => ({ ...draft, labels: draft.labels ?? [], notes: draft.notes ?? [] })), archived, pinnedProjects: pinned, inbox: parseMarks(value?.inbox), chats: parseChats((value as { chats?: unknown } | null)?.chats) };
}

let chain: Promise<unknown> = Promise.resolve();
const listeners = new Set<() => void>();

// Told after every saved change (the live updates look again: a snooze sets when its row comes back).
export function onStoreChange(listener: () => void): () => void {
  listeners.add(listener);
  return () => void listeners.delete(listener);
}
let cache: { path: string; data: StoreData } | null = null;

async function load(path: string): Promise<StoreData> {
  if (cache?.path === path) return cache.data;
  let data: StoreData;
  try {
    data = parseStore(await readFile(path, "utf8"));
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
    data = structuredClone(EMPTY);
  }
  cache = { path, data };
  return data;
}

export async function readStore(): Promise<StoreData> {
  await chain.catch(() => {});
  return structuredClone(await load(storePath()));
}

// Runs `change` on a copy of the data and saves the result, one change at a time. What `change`
// returns is passed back.
export function updateStore<T>(change: (data: StoreData) => T | Promise<T>): Promise<T> {
  const run = chain.then(async () => {
    const path = storePath();
    const data = structuredClone(await load(path));
    const result = await change(data);
    await mkdir(dirname(path), { recursive: true });
    const temp = `${path}.${process.pid}.tmp`;
    await writeFile(temp, `${JSON.stringify(data, null, 2)}\n`);
    await rename(temp, path);
    cache = { path, data };
    for (const listener of listeners) listener();
    return result;
  });
  chain = run.catch(() => {});
  return run;
}

// Forgets the cached copy (tests point PASEO_MULTICA_DATA somewhere new).
export function resetStoreCache(): void {
  cache = null;
}

const ALPHABET = "abcdefghijklmnopqrstuvwxyz0123456789";

export function newDraftId(random: () => number = Math.random): string {
  let tail = "";
  for (let i = 0; i < 12; i++) tail += ALPHABET[Math.floor(random() * ALPHABET.length)];
  return `draft-${tail}`;
}
