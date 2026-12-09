// Hosts that are on but can't be reached right now. A host that drops out keeps its last rows on
// screen, dimmed and without live badges, under one banner per list ("Can't reach Build box.
// Showing what it last sent."), instead of vanishing. The pure parts are tested in host-down.test.ts.
import { createContext, useContext } from "react";
import type { HostButton } from "./host-selection";

// How long a host may be connecting before it counts as unreachable (a fresh load connects first).
export const CONNECTING_GRACE_MS = 3_000;
// A transport failure marks the host unreachable until a call to it succeeds, or for this long.
export const FAILURE_TTL_MS = 60_000;

export interface DownInput {
  buttons: readonly Pick<HostButton, "id" | "dot">[];
  off: readonly string[];
  // Hosts that were usable earlier this session.
  seen: ReadonlySet<string>;
  // When each host's dot last left "ok" (for the connecting grace).
  notOkSince: ReadonlyMap<string, number>;
  // When a call to each host last failed with a transport error (cleared on success).
  failedAt: ReadonlyMap<string, number>;
  // When each host's dot last turned "ok": a failure from before it came back no longer counts.
  okSince: ReadonlyMap<string, number>;
  now: number;
}

// The hosts to report, in button order. A host turned off never is. The screen's own host counts
// too: its screen stays up while its daemon is gone, so give it its Paseo status as its dot. "unavailable" (no usable plugin)
// only counts for a host that was usable earlier this session: its plugin went away with it.
export function unreachableHosts(input: DownInput): string[] {
  return input.buttons
    .filter((button) => {
      if (input.off.includes(button.id)) return false;
      const failed = input.failedAt.get(button.id);
      if (failed !== undefined && input.now - failed < FAILURE_TTL_MS && failed >= (input.okSince.get(button.id) ?? 0)) return true;
      if (button.dot === "offline") return true;
      if (button.dot === "connecting") return input.now - (input.notOkSince.get(button.id) ?? input.now) >= CONNECTING_GRACE_MS;
      if (button.dot === "unavailable") return input.seen.has(button.id);
      return false;
    })
    .map((button) => button.id);
}

// The banner's words: "Can't reach Build box. Showing what it last sent.", or without the second
// sentence when nothing came from it this session. Several hosts share one line.
export function unreachableMessage(hosts: readonly { label: string; seen: boolean }[]): string {
  if (hosts.length === 0) return "";
  const names = hosts.map((host) => host.label);
  const list = names.length === 1 ? names[0] : `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`;
  const seen = hosts.filter((host) => host.seen).length;
  if (seen === 0) return `Can't reach ${list}.`;
  return `Can't reach ${list}. Showing what ${hosts.length === 1 ? "it" : "they"} last sent.`;
}

// Recent transport failures, by host. callOn (source.tsx) records every call's outcome.
const failures = new Map<string, number>();
const listeners = new Set<() => void>();
let version = 0;

function notify() {
  version += 1;
  for (const listener of [...listeners]) listener();
}

export function noteCallFailed(hostId: string, now = Date.now()) {
  const had = failures.has(hostId);
  failures.set(hostId, now);
  if (!had) notify();
}

export function noteCallOk(hostId: string) {
  if (failures.delete(hostId)) notify();
}

export function callFailures(): ReadonlyMap<string, number> {
  return failures;
}

export function failuresVersion(): number {
  return version;
}

export function subscribeFailures(listener: () => void): () => void {
  listeners.add(listener);
  return () => void listeners.delete(listener);
}

// Set around a row whose host can't be reached: its live badges ("Working", queued) hide, since they
// are no longer known to be true.
export const StaleContext = createContext(false);

export function useStale(): boolean {
  return useContext(StaleContext);
}
