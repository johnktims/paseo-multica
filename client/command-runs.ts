// The ticket command prompt's runs (issue #62), kept in memory for the session: the last few per
// ticket, on whichever host the ticket is. A run streams through the ticket host's own copy of the
// plugin (host-links.ts), so a ticket on another host runs its command there. The store lives on
// globalThis, shared by every host's copy of this module, so leaving the ticket and coming back
// (even through another host's screen) finds the run still going. Nothing here is saved or sent
// anywhere but to the ticket's host.
import { useSyncExternalStore } from "react";
import { commandExtendRpc, commandRunSubscription, commandStopRpc } from "../shared/contracts";
import { applyEvent, failRun, keepRuns, newRun, type CommandRun } from "./command-model";
import { transportFor } from "./host-links";
import { callOn, sourceKey, type Source } from "./source";

interface Store {
  runs: Map<string, CommandRun[]>;
  handles: Map<string, () => void>;
  listeners: Set<() => void>;
  version: number;
  nextId: number;
}

const KEY = Symbol.for("paseo-plugin-multica.command-runs.v1");

function store(): Store {
  const scope = globalThis as unknown as Record<symbol, Store | undefined>;
  return (scope[KEY] ??= { runs: new Map(), handles: new Map(), listeners: new Set(), version: 0, nextId: 1 });
}

const ticketKey = (source: Source, issueId: string) => `${sourceKey(source)}|${issueId}`;

function update(key: string, id: string, change: (run: CommandRun) => CommandRun) {
  const current = store();
  const runs = current.runs.get(key) ?? [];
  const run = runs.find((item) => item.id === id);
  if (!run) return;
  current.runs.set(key, keepRuns(runs, change(run)));
  current.version += 1;
  for (const listener of [...current.listeners]) listener();
}

function subscribe(listener: () => void) {
  const current = store();
  current.listeners.add(listener);
  return () => current.listeners.delete(listener);
}

const EMPTY: CommandRun[] = [];

export function useCommandRuns(source: Source, issueId: string): CommandRun[] {
  const key = ticketKey(source, issueId);
  return useSyncExternalStore(subscribe, () => store().runs.get(key) ?? EMPTY);
}

export function isRunning(run: CommandRun | undefined): boolean {
  return run?.status === "starting" || run?.status === "running";
}

// Starts the command the user typed. Only the ticket id and the text go to the host; it finds the
// directory itself.
export function startCommand(source: Source, issueId: string, identifier: string, command: string): void {
  const current = store();
  const key = ticketKey(source, issueId);
  const runs = current.runs.get(key) ?? [];
  if (isRunning(runs[runs.length - 1])) return;
  const id = String(current.nextId++);
  current.runs.set(key, keepRuns(runs, newRun(id, command, Date.now())));
  current.version += 1;
  for (const listener of [...current.listeners]) listener();
  const transport = transportFor(source.hostId);
  if (!transport) {
    update(key, id, (run) => failRun(run, "Multica isn't reachable on this host"));
    return;
  }
  const input = { issueId, identifier, command, ...(source.connection ? { connection: source.connection } : {}) };
  let handle: ReturnType<typeof transport.subscribe> | null = null;
  const release = () => {
    if (current.handles.get(id) === release) current.handles.delete(id);
    handle?.();
  };
  try {
    handle = transport.subscribe(
      commandRunSubscription,
      input,
      (event) => {
        update(key, id, (run) => applyEvent(run, event, Date.now()));
        if (event.type === "exit") release();
      },
      { onClosed: (closed) => update(key, id, (run) => failRun(run, closed?.error?.message ?? "The connection to the host closed")) },
    );
  } catch (error) {
    update(key, id, (run) => failRun(run, (error as Error).message));
    return;
  }
  current.handles.set(id, release);
  handle.ready.catch((error: Error) => {
    update(key, id, (run) => failRun(run, error?.message ?? "The host refused the command"));
    release();
  });
}

export function stopCommand(source: Source, issueId: string): Promise<unknown> {
  return callOn(source, commandStopRpc, { issueId });
}

export async function keepRunning(source: Source, issueId: string): Promise<void> {
  const result = await callOn(source, commandExtendRpc, { issueId });
  if (!result) return;
  const key = ticketKey(source, issueId);
  const runs = store().runs.get(key) ?? [];
  const last = runs[runs.length - 1];
  const now = Date.now();
  if (last) update(key, last.id, (run) => ({ ...run, deadlineAt: now + result.remainingMs, limitAt: now + result.maxRemainingMs }));
}

export function clearRuns(source: Source, issueId: string) {
  const current = store();
  const key = ticketKey(source, issueId);
  const runs = (current.runs.get(key) ?? []).filter(isRunning);
  current.runs.set(key, runs);
  current.version += 1;
  for (const listener of [...current.listeners]) listener();
}
