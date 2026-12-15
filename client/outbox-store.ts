// Keeps the device's comment outbox (client/outbox.ts), saves it in the device settings and sends it.
//
// Every host's copy of the plugin runs in one JavaScript realm and shares this state on globalThis,
// so an entry is sent once, by whichever copy gets to it, and shows on every screen. A send needs the
// ticket's host: it goes through that host's copy (host-links.ts), and waits while the host isn't
// connected. After a reload the saved entries come back and the unfinished ones are sent again,
// under the same idempotency key.
import { useSettings } from "@getpaseo/plugin/client";
import type { QueryClient } from "@tanstack/react-query";
import { useEffect, useSyncExternalStore } from "react";
import { removePriority } from "./priority-tickets";
import { keepActive } from "./active-tickets";
import { addCommentRpc, type IssueCard, chatSendRpc, outboxSettings, prOpRunRpc, prPageRpc, type StagedFile } from "../shared/contracts";
import { draftPageKey, readDraft, requestDraftFocus, writeDraft } from "./drafts";
import { releasePreviews, restoreImages } from "./pending-images-store";
import { subscribeLinks, transportFor } from "./host-links";
import { callOn, HostUnavailableError, keyFor } from "./source";
import { parseSourceKey } from "./source-key";
import {
  chatIdOf,
  chatSendInput,
  dismiss,
  editedDraft,
  enqueue,
  markFailed,
  markPrDone,
  markSending,
  markSent,
  markWaiting,
  markHeld,
  isHoldMessage,
  merge,
  newOutboxId,
  prune,
  readyToSend,
  remove,
  retry,
  sendInput,
  type NewEntry,
  type OutboxEntry,
} from "./outbox";

// No answer by then: the entry is marked not sent (Retry is safe: see server/comment-add.ts). Longer
// than the server's own 20 s limit, shorter than the app's 60 s wait for a connection.
const SEND_TIMEOUT_MS = 45_000;
const TICK_MS = 5_000;
// A comment the host asked to hold (its local agent is busy and can't queue) is tried again after this.
const HOLD_RETRY_MS = 5_000;

interface Shared {
  entries: OutboxEntry[];
  version: number;
  listeners: Set<() => void>;
  inFlight: Set<string>;
  // Removed in this app session: a save from before must not bring them back.
  removed: Set<string>;
  hydrated: boolean;
  dirty: boolean;
  saving: boolean;
  savedRevision: string | null;
  clients: Set<QueryClient>;
  onSent: Map<string, () => void>;
  // Tickets on screen now, by lane; the alert on other screens leaves their failures to them.
  shown: Map<string, number>;
  shownVersion: number;
  timer: ReturnType<typeof setInterval> | null;
  linksWatched: boolean;
  // Entries held by their host, until when (missing from a copy made by an older version).
  holdUntil?: Map<string, number>;
}

const KEY = Symbol.for("paseo-plugin-multica.outbox.v1");

function shared(): Shared {
  const scope = globalThis as unknown as Record<symbol, Shared | undefined>;
  return (scope[KEY] ??= {
    entries: [],
    version: 0,
    listeners: new Set(),
    inFlight: new Set(),
    removed: new Set(),
    hydrated: false,
    dirty: false,
    saving: false,
    savedRevision: null,
    clients: new Set(),
    onSent: new Map(),
    shown: new Map(),
    shownVersion: 0,
    timer: null,
    linksWatched: false,
  });
}

function update(edit: (entries: OutboxEntry[]) => OutboxEntry[]) {
  const state = shared();
  const next = edit(state.entries);
  if (next === state.entries) return;
  for (const entry of state.entries) if (!next.some((kept) => kept.id === entry.id)) state.removed.add(entry.id);
  state.entries = next;
  state.version += 1;
  state.dirty = true;
  for (const listener of [...state.listeners]) listener();
  startTicking();
}

function subscribe(listener: () => void) {
  const state = shared();
  state.listeners.add(listener);
  return () => state.listeners.delete(listener);
}

export function outboxEntries(): OutboxEntry[] {
  return shared().entries;
}

export function useOutboxEntries(): OutboxEntry[] {
  return useSyncExternalStore(subscribe, outboxEntries, outboxEntries);
}

// --- Sending ---------------------------------------------------------------------------------------

function withTimeout<T>(promise: Promise<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`No answer within ${SEND_TIMEOUT_MS / 1000} seconds. It may have been posted; Retry won't post it twice.`)), SEND_TIMEOUT_MS);
    promise.then(
      (value) => {
        clearTimeout(timer);
        resolve(value);
      },
      (error) => {
        clearTimeout(timer);
        reject(error);
      },
    );
  });
}

function refresh(entry: OutboxEntry) {
  const source = parseSourceKey(entry.source);
  const chatId = chatIdOf(entry);
  for (const client of shared().clients) {
    if (chatId) {
      void client.invalidateQueries({ queryKey: keyFor(source, "chat", chatId) });
      void client.invalidateQueries({ queryKey: keyFor(source, "chats") });
      continue;
    }
    for (const part of ["comments", "activity"]) void client.invalidateQueries({ queryKey: keyFor(source, part, entry.issueId) });
    if (entry.pr) void client.invalidateQueries({ queryKey: keyFor(source, "pr-page", entry.pr.repo, entry.pr.number) });
  }
}

// The PR comment, unless an earlier attempt already posted it (gh has no idempotency key, so a
// retry looks for the viewer's comment with the same text first).
async function postOnPr(entry: OutboxEntry) {
  const source = parseSourceKey(entry.source);
  const pr = entry.pr!;
  if (entry.attempts > 1) {
    const page = await callOn(source, prPageRpc, { repo: pr.repo, number: pr.number });
    const since = Date.parse(entry.createdAt) - 60_000;
    if (page.comments.some((comment) => comment.author === page.viewer.login && comment.body.trim() === pr.body.trim() && Date.parse(comment.at) >= since)) return;
  }
  await callOn(source, prOpRunRpc, { repo: pr.repo, number: pr.number, op: { kind: "comment", body: pr.body } });
}

async function send(entry: OutboxEntry) {
  const state = shared();
  state.inFlight.add(entry.id);
  update((entries) => markSending(entries, entry.id));
  const current = () => state.entries.find((item) => item.id === entry.id)!;
  let step: "pr" | "ticket" = "ticket";
  try {
    if (!transportFor(parseSourceKey(entry.source).hostId)) throw new HostUnavailableError("host not connected");
    if (current().pr && !current().pr!.done) {
      step = "pr";
      await withTimeout(postOnPr(current()));
      update((entries) => markPrDone(entries, entry.id));
      step = "ticket";
    }
    const posted = chatIdOf(current())
      ? await withTimeout(callOn(parseSourceKey(entry.source), chatSendRpc, chatSendInput(current())))
      : await withTimeout(callOn(parseSourceKey(entry.source), addCommentRpc, sendInput(current())));
    update((entries) => markSent(entries, entry.id, posted.id));
    if (entry.files?.length) releasePreviews(entry.files.map((file) => file.id));
    if (!chatIdOf(entry)) {
      const source = parseSourceKey(entry.source);
      const key = keyFor(source, "issue", entry.issueId);
      const ticket = [...state.clients].map((client) => client.getQueryData<Pick<IssueCard, "identifier" | "title">>(key)).find(Boolean);
      keepActive(source, { issueId: entry.issueId, identifier: ticket?.identifier ?? entry.identifier ?? entry.issueId, title: ticket?.title ?? entry.identifier ?? entry.issueId });
    }
    refresh(entry);
    const done = state.onSent.get(entry.id);
    state.onSent.delete(entry.id);
    if (entry.priorityAt) removePriority({ source: entry.source, issueId: entry.issueId, at: entry.priorityAt });
    done?.();
  } catch (error) {
    if (error instanceof HostUnavailableError) update((entries) => markWaiting(entries, entry.id));
    else if (isHoldMessage((error as Error).message ?? "")) {
      update((entries) => markHeld(entries, entry.id, (error as Error).message));
      (state.holdUntil ??= new Map()).set(entry.id, Date.now() + HOLD_RETRY_MS);
    } else update((entries) => markFailed(entries, entry.id, (error as Error).message || "Unknown error", step));
    if (step === "ticket" && current()?.pr?.done) refresh(entry);
  } finally {
    state.inFlight.delete(entry.id);
    pump();
  }
}

// Starts every entry that can go now.
export function pump() {
  const state = shared();
  for (const entry of readyToSend(state.entries, state.inFlight)) {
    // A waiting entry for a host that isn't connected stays put until the host comes.
    if (!transportFor(parseSourceKey(entry.source).hostId)) continue;
    // One the host asked to hold goes again a little later.
    if ((state.holdUntil?.get(entry.id) ?? 0) > Date.now()) continue;
    state.holdUntil?.delete(entry.id);
    void send(entry);
  }
}

function startTicking() {
  const state = shared();
  if (!state.linksWatched) {
    state.linksWatched = true;
    subscribeLinks(() => pump());
  }
  if (state.timer || state.entries.length === 0) return;
  state.timer = setInterval(() => {
    update((entries) => prune(entries, new Set()));
    pump();
    if (state.entries.length === 0 && state.timer) {
      clearInterval(state.timer);
      state.timer = null;
    }
  }, TICK_MS);
}

// --- Actions ---------------------------------------------------------------------------------------

// Adds a comment and starts sending. `onSent` runs once Multica has it (in this app session).
export function queueComment(entry: Omit<NewEntry, "id">, onSent?: () => void): string {
  const id = newOutboxId();
  if (onSent) shared().onSent.set(id, onSent);
  update((entries) => enqueue(entries, { ...entry, id }));
  pump();
  return id;
}

export function retryEntry(id: string) {
  update((entries) => retry(entries, id));
  pump();
}

// Edit keeps the thumbnails: its images go back to the box.
export function discardEntry(id: string, keepPreviews = false) {
  shared().onSent.delete(id);
  const files = shared().entries.find((item) => item.id === id)?.files;
  if (files?.length && !keepPreviews) releasePreviews(files.map((file) => file.id));
  update((entries) => remove(entries, id));
  pump();
}

// Takes the entry out and puts its text back in the box it came from (after anything typed there),
// its page back as the chip, and the focus in the box with the caret at the end (issue #157).
export function editEntry(id: string) {
  const entry = shared().entries.find((item) => item.id === id);
  if (!entry || entry.status === "sending") return;
  const { text, page } = editedDraft(entry, readDraft<string>(entry.draftKey) ?? "");
  if (page) writeDraft(draftPageKey(entry.draftKey), page);
  writeDraft(entry.draftKey, text);
  if (entry.files?.length) restoreImages(entry.draftKey, entry.files);
  discardEntry(id, true);
  requestDraftFocus(entry.draftKey);
}

// A message handed back by its host (a local chat's refused message): into the box, with its images.
export function restoreDraft(draftKey: string, text: string, files: readonly StagedFile[]) {
  const typed = readDraft<string>(draftKey) ?? "";
  writeDraft(draftKey, typed.trim() && text ? `${typed.replace(/\s+$/, "")}\n\n${text}` : typed.trim() ? typed : text);
  if (files.length) restoreImages(draftKey, files);
  requestDraftFocus(draftKey);
}

export function dismissEntry(id: string) {
  update((entries) => dismiss(entries, id));
}

// Sent entries whose comment the ticket now shows.
export function forgetShown(commentIds: ReadonlySet<string>) {
  update((entries) => prune(entries, commentIds));
}

// --- Hooks ---------------------------------------------------------------------------------------

// Mounted by every screen (ScreenRoot): loads the saved outbox once, saves changes, registers the
// screen's query cache so a sent comment refreshes the ticket everywhere.
export function useOutboxRuntime(client: QueryClient) {
  const settings = useSettings(outboxSettings);
  const version = useSyncExternalStore(subscribe, () => shared().version, () => shared().version);
  useEffect(() => {
    const state = shared();
    state.clients.add(client);
    return () => void state.clients.delete(client);
  }, [client]);
  useEffect(() => {
    const state = shared();
    if (settings.status !== "ready") return;
    if (!state.hydrated) {
      state.hydrated = true;
      const merged = merge(state.entries, settings.values.entries, state.removed);
      for (const entry of merged) {
        if (entry.priorityAt && entry.status === "sent") {
          removePriority({ source: entry.source, issueId: entry.issueId, at: entry.priorityAt });
        }
      }
      if (merged !== state.entries) {
        update(() => merged);
        // What was saved needs no saving again.
        if (merged.length === settings.values.entries.length) state.dirty = false;
      }
      pump();
    }
    // One save per settings revision: the next one waits for the saved values to come back.
    if (!state.dirty || state.saving || state.savedRevision === settings.revision) return;
    state.saving = true;
    state.dirty = false;
    const revision = settings.revision;
    void settings
      .save({ entries: state.entries }, revision)
      .then((saved) => {
        if (saved) state.savedRevision = revision;
        else {
          state.dirty = true;
          void settings.reload();
        }
      })
      .catch(() => (state.dirty = true))
      .finally(() => (state.saving = false));
  }, [settings.status, settings.status === "ready" ? settings.revision : null, version]);
}

// While a ticket is on screen its failures show there, not in the alert on other screens.
export function useShownTicket(lane: string | null) {
  useEffect(() => {
    if (!lane) return;
    const state = shared();
    state.shown.set(lane, (state.shown.get(lane) ?? 0) + 1);
    shownChanged();
    return () => {
      const count = (state.shown.get(lane) ?? 1) - 1;
      if (count > 0) state.shown.set(lane, count);
      else state.shown.delete(lane);
      shownChanged();
    };
  }, [lane]);
}

function shownChanged() {
  const state = shared();
  state.shownVersion += 1;
  for (const listener of [...state.listeners]) listener();
}

// The lanes of the tickets on screen, re-rendering when they change.
export function useShownLanes(): ReadonlySet<string> {
  useSyncExternalStore(subscribe, () => shared().shownVersion, () => shared().shownVersion);
  return new Set(shared().shown.keys());
}
