// The device's outbox for comments (issue #68). Pressing Send adds an entry here and clears the box
// at once, so typing and sending more is never blocked. Entries go out strictly in order, one at a
// time per ticket (a "lane"); a failed entry keeps its text and holds the ones behind it until it is
// retried, edited or discarded. Each entry's id is its idempotency key on Multica
// (server/comment-add.ts), so sending it again after an unknown outcome never posts it twice.
// Pure, so it is tested; client/outbox-store.ts keeps the list, saves it and sends.
import type { ChatPage } from "../shared/chat-page";
import type { StagedFile } from "../shared/contracts";

export type OutboxStatus = "queued" | "sending" | "failed" | "sent";

export interface OutboxPrStep {
  repo: string;
  number: number;
  // What goes on the pull request; the ticket gets `content`.
  body: string;
  done: boolean;
}

export interface OutboxEntry {
  id: string;
  // The ticket's source (client/source-key.ts): its host and connection.
  source: string;
  issueId: string;
  // The ticket key, for messages shown elsewhere ("Not sent to LUM-4").
  identifier: string | null;
  parentId: string | null;
  content: string;
  // The draft the text came from, so Edit can put it back there.
  draftKey: string;
  createdAt: string;
  status: OutboxStatus;
  // Sends started. More than zero: Multica may already have it (the server then checks).
  attempts: number;
  error: string | null;
  // The step that failed, for an entry that comments on a pull request first.
  failedStep: "pr" | "ticket" | null;
  commentId: string | null;
  sentAt: string | null;
  // "Comment and tell the agent" from a pull request: the PR comment goes first.
  pr: OutboxPrStep | null;
  // Its failure was dismissed from the alert shown on other screens (still shown on its ticket).
  dismissed: boolean;
  // A chat message sent with the page behind the chat (issue #156): what was typed and the page,
  // so Edit puts the text back with the page as the composer's chip (issue #157). Missing from
  // entries saved by an older version.
  context?: OutboxContext | null;
  // Images staged on the message's host (SWE-1658: pending-images.ts); their ids go with the send.
  // Missing from entries saved by an older version.
  files?: StagedFile[] | null;
  // The specific Priority entry this reply finishes when acknowledged.
  priorityAt?: string;
}

export interface OutboxContext {
  text: string;
  page: ChatPage;
}

export type NewEntry = Pick<OutboxEntry, "id" | "source" | "issueId" | "identifier" | "parentId" | "content" | "draftKey" | "priorityAt"> & { pr?: Omit<OutboxPrStep, "done"> | null; context?: OutboxContext | null; files?: StagedFile[] | null };

// A sent entry is shown until the ticket's comments include it; one nobody looks at goes after this.
export const SENT_KEEP_MS = 120_000;

// A message in a Multica chat (issue #100) goes through the same outbox, in a lane of its own per
// chat. Its `issueId` is "chat:<chat id>": no ticket id has a colon, so a copy of the plugin from
// before chats (which would post it as a comment) is refused by the RPC's own id check.
export const CHAT_PREFIX = "chat:";

export function chatLane(chatId: string): string {
  return `${CHAT_PREFIX}${chatId}`;
}

export function isChatEntry(entry: Pick<OutboxEntry, "issueId">): boolean {
  return entry.issueId.startsWith(CHAT_PREFIX);
}

export function chatIdOf(entry: Pick<OutboxEntry, "issueId">): string | null {
  return isChatEntry(entry) ? entry.issueId.slice(CHAT_PREFIX.length) : null;
}

export function laneOf(entry: Pick<OutboxEntry, "source" | "issueId">): string {
  return `${entry.source}:${entry.issueId}`;
}

// A random id that is also a valid idempotency key (letters, digits, - and _).
export function newOutboxId(random: () => number = Math.random, now = Date.now()): string {
  let tail = "";
  for (let i = 0; i < 12; i++) tail += "abcdefghijklmnopqrstuvwxyz0123456789"[Math.floor(random() * 36)];
  return `${now.toString(36)}-${tail}`;
}

export function enqueue(entries: OutboxEntry[], entry: NewEntry, now = new Date()): OutboxEntry[] {
  if (entries.some((existing) => existing.id === entry.id)) return entries;
  return [
    ...entries,
    {
      ...entry,
      createdAt: now.toISOString(),
      status: "queued",
      attempts: 0,
      error: null,
      failedStep: null,
      commentId: null,
      sentAt: null,
      pr: entry.pr ? { ...entry.pr, done: false } : null,
      dismissed: false,
      context: entry.context ?? null,
      files: entry.files?.length ? entry.files : null,
    },
  ];
}

// What Edit puts back in the box an entry came from: its text after anything typed there since, and
// the page it went with (shown as the chip again, not as the mention or Context line it was sent as).
export function editedDraft(entry: Pick<OutboxEntry, "content" | "pr" | "context">, typed: string): { text: string; page: ChatPage | null } {
  const text = entry.pr ? entry.pr.body : entry.context ? entry.context.text : entry.content;
  return { text: typed.trim() ? `${typed.replace(/\s+$/, "")}\n\n${text}` : text, page: entry.context?.page ?? null };
}

function change(entries: OutboxEntry[], id: string, edit: (entry: OutboxEntry) => OutboxEntry): OutboxEntry[] {
  return entries.map((entry) => (entry.id === id ? edit(entry) : entry));
}

// The entries to start now: the first unsent entry of each lane, when it is waiting. One left as
// "sending" without a send in flight (the app was reloaded or closed mid-send) is started again; its
// attempt count tells the server to make sure it isn't posted twice.
export function readyToSend(entries: OutboxEntry[], inFlight: ReadonlySet<string>): OutboxEntry[] {
  const seen = new Set<string>();
  const ready: OutboxEntry[] = [];
  for (const entry of entries) {
    if (entry.status === "sent") continue;
    const lane = laneOf(entry);
    if (seen.has(lane)) continue;
    seen.add(lane);
    if (inFlight.has(entry.id)) continue;
    if (entry.status === "queued" || entry.status === "sending") ready.push(entry);
  }
  return ready;
}

// Whether an entry waits behind a failed one in its lane.
export function heldBy(entries: OutboxEntry[], id: string): OutboxEntry | null {
  const target = entries.find((entry) => entry.id === id);
  if (!target) return null;
  for (const entry of entries) {
    if (entry.id === id) return null;
    if (laneOf(entry) === laneOf(target) && entry.status === "failed") return entry;
  }
  return null;
}

export function markSending(entries: OutboxEntry[], id: string): OutboxEntry[] {
  return change(entries, id, (entry) => ({ ...entry, status: "sending", attempts: entry.attempts + 1, error: null, failedStep: null }));
}

// The pull request comment is posted; the ticket comment is next.
export function markPrDone(entries: OutboxEntry[], id: string): OutboxEntry[] {
  return change(entries, id, (entry) => (entry.pr ? { ...entry, pr: { ...entry.pr, done: true } } : entry));
}

export function markSent(entries: OutboxEntry[], id: string, commentId: string, now = new Date()): OutboxEntry[] {
  return change(entries, id, (entry) => ({ ...entry, status: "sent", commentId, sentAt: now.toISOString(), error: null, failedStep: null }));
}

export function markFailed(entries: OutboxEntry[], id: string, error: string, step: "pr" | "ticket"): OutboxEntry[] {
  return change(entries, id, (entry) => ({ ...entry, status: "failed", error: failureText(error), failedStep: step, dismissed: false }));
}

// The reason, without the wrapping Paseo and the CLI add ("Request failed: multica issue comment
// add failed: …  requestType=… code=…").
export function failureText(message: string): string {
  const text = message
    .replace(/^Request failed:\s*/i, "")
    .replace(/\s*requestType=\S+(\s+code=\S+)?\s*$/, "")
    .replace(/^multica [a-z -]+? failed:\s*/i, "")
    .trim();
  return text || "Unknown error";
}

// Back to waiting, without touching anything sent, e.g. when its host is not connected right now.
export function markWaiting(entries: OutboxEntry[], id: string): OutboxEntry[] {
  return change(entries, id, (entry) => (entry.status === "sending" ? { ...entry, status: "queued" } : entry));
}

// The host can't take it yet but will (a local agent busy on a Paseo without a queue, which must not
// be interrupted): back to waiting, with the host's reason shown, to be sent again later.
export const WAITING_PREFIX = "Waiting: ";

export function isHoldMessage(message: string): boolean {
  return failureText(message).startsWith(WAITING_PREFIX);
}

export function markHeld(entries: OutboxEntry[], id: string, message: string): OutboxEntry[] {
  return change(entries, id, (entry) => (entry.status === "sending" ? { ...entry, status: "queued", error: failureText(message) } : entry));
}

export function retry(entries: OutboxEntry[], id: string): OutboxEntry[] {
  return change(entries, id, (entry) => (entry.status === "failed" ? { ...entry, status: "queued", error: null, failedStep: null } : entry));
}

export function dismiss(entries: OutboxEntry[], id: string): OutboxEntry[] {
  return change(entries, id, (entry) => ({ ...entry, dismissed: true }));
}

// Discard, or Edit (the caller puts the text back in its box). Only an entry that isn't being sent.
export function remove(entries: OutboxEntry[], id: string): OutboxEntry[] {
  return entries.filter((entry) => entry.id !== id || entry.status === "sending");
}

// Sent entries the ticket's comments now include, and sent entries older than SENT_KEEP_MS, go.
export function prune(entries: OutboxEntry[], known: ReadonlySet<string>, now = Date.now()): OutboxEntry[] {
  const kept = entries.filter((entry) => entry.status !== "sent" || (!known.has(entry.commentId ?? "") && now - Date.parse(entry.sentAt ?? "") < SENT_KEEP_MS));
  return kept.length === entries.length ? entries : kept;
}

// The entries for one ticket, in order: what its timeline shows.
export function entriesFor(entries: OutboxEntry[], source: string, issueId: string): OutboxEntry[] {
  return entries.filter((entry) => entry.source === source && entry.issueId === issueId);
}

// Merging what was saved on the device with what this app session holds: the session's copy of an
// entry wins (it is newer), saved entries the session doesn't know are added in their place, and
// entries the session removed stay removed.
export function merge(session: OutboxEntry[], saved: OutboxEntry[], removed: ReadonlySet<string>): OutboxEntry[] {
  const ids = new Set(session.map((entry) => entry.id));
  const extra = saved.filter((entry) => !ids.has(entry.id) && !removed.has(entry.id));
  if (extra.length === 0) return session;
  return [...extra, ...session].sort((a, b) => a.createdAt.localeCompare(b.createdAt));
}

// What the server needs to send an entry: `retry` when an earlier attempt may have reached it.
export function sendInput(entry: OutboxEntry) {
  return { issueId: entry.issueId, content: entry.content, parentId: entry.parentId, clientId: entry.id, retry: entry.attempts > 1, since: entry.createdAt, ...fileIds(entry) };
}

function fileIds(entry: OutboxEntry): { files?: string[] } {
  return entry.files?.length ? { files: entry.files.map((file) => file.id) } : {};
}

// The same for a chat message.
export function chatSendInput(entry: OutboxEntry) {
  return { chatId: chatIdOf(entry)!, content: entry.content, clientId: entry.id, retry: entry.attempts > 1, since: entry.createdAt, ...fileIds(entry) };
}

// The line under a pending comment.
export function statusLine(entry: OutboxEntry, held: OutboxEntry | null, hostReachable: boolean): string {
  if (entry.status === "sent") return "Sent";
  if (entry.status === "failed") {
    const where = entry.failedStep === "pr" ? "Not posted on the pull request" : entry.pr?.done ? "Posted on the pull request; not sent to the ticket" : "Not sent";
    return entry.error ? `${where} · ${entry.error}` : where;
  }
  if (held) return isChatEntry(entry) ? "Waiting: the message above wasn't sent" : "Waiting: the comment above wasn't sent";
  if (entry.status === "queued" && entry.error?.startsWith(WAITING_PREFIX)) return entry.error;
  if (!hostReachable) return "Waiting for the host to connect";
  if (entry.status === "sending") return entry.pr && !entry.pr.done ? "Posting on the pull request…" : entry.files?.length ? `Sending with ${entry.files.length === 1 ? "1 image" : `${entry.files.length} images`}…` : "Sending…";
  return "Waiting to send";
}
