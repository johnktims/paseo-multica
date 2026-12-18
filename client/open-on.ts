// Opening a screen on a given host: through that host's own copy of the plugin when it can (so
// Paseo's header host picker names the host; see routing.ts), else here with `host` in the params.
//
// Each installation has its own query cache, so a screen opened by another host's copy would start
// empty. What this copy has already loaded (Multica data only, keyed by source, so valid in any
// copy) is handed over with it, and that copy's next screen takes what it lacks or has older.
import type { PluginOpenScreenInput } from "@getpaseo/plugin/client";
import { useQueryClient, type QueryClient } from "@tanstack/react-query";
import { createContext, useCallback, useContext, useEffect } from "react";
import { openerFor, ownHostId } from "./host-links";
import { useShownHosts } from "./hosts";
import { planOpen, type ScreenInput } from "./routing";

export type OpenScreen = (input: PluginOpenScreenInput) => void;

// An open sidebar ticket can handle navigation without adding Paseo history entries. `inPlace` says
// the ticket advances (Next, Previous, Active, the Inbox queue) rather than following a link.
export const SidebarTicketNavigation = createContext<((target: string, input: ScreenInput, inPlace: boolean) => void) | null>(null);

let advancing = false;

// Opens a ticket as the next one in a queue: the phone's ticket reader swaps it in place, where a
// followed link goes on top with a way back. Routed screens open it as before.
// True inside the phone's sidebar reader, where a followed ticket link opens on the reader's stack
// (so Back returns to the ticket it came from) instead of replacing the ticket in place.
export function useInSidebarReader(): boolean {
  return useContext(SidebarTicketNavigation) !== null;
}

// Inside the phone's sidebar reader, the ticket an entry shows right now. Next, Previous and the Inbox
// queue change it inside the screen; the reader's top bar, its "Back to …" and a pull request's Back to
// ticket follow it.
export interface ShownTicket { issueId: string; identifier: string; title: string }
export const SidebarReaderShown = createContext<((ticket: ShownTicket) => void) | null>(null);
export function useReportShownTicket(ticket: ShownTicket | null) {
  const report = useContext(SidebarReaderShown);
  useEffect(() => {
    if (report && ticket) report(ticket);
  }, [report, ticket?.issueId, ticket?.identifier, ticket?.title]);
}

export function openInPlace(open: () => void) {
  advancing = true;
  try {
    open();
  } finally {
    advancing = false;
  }
}

interface Entry {
  queryKey: readonly unknown[];
  data: unknown;
  updatedAt: number;
}

// A handoff not picked up quickly (the other copy failed to open the screen) is dropped.
const HANDOFF_TTL_MS = 30_000;
const KEY = Symbol.for("paseo-plugin-multica.handoff");

function handoffs(): Map<string, { at: number; entries: Entry[] }> {
  const scope = globalThis as unknown as Record<symbol, Map<string, { at: number; entries: Entry[] }> | undefined>;
  return (scope[KEY] ??= new Map());
}

function handOff(target: string, cache: QueryClient) {
  const entries = cache
    .getQueryCache()
    .getAll()
    .filter((query) => query.queryKey[0] === "multica" && query.state.status === "success" && query.state.data !== undefined)
    .map((query) => ({ queryKey: query.queryKey, data: query.state.data, updatedAt: query.state.dataUpdatedAt }));
  handoffs().set(target, { at: Date.now(), entries });
}

// Called as a screen of this host first renders: fills its cache from what another copy handed over.
export function adoptHandoff(host: string, cache: QueryClient) {
  const handoff = handoffs().get(host);
  if (!handoff) return;
  handoffs().delete(host);
  if (Date.now() - handoff.at > HANDOFF_TTL_MS) return;
  for (const entry of handoff.entries) {
    const mine = cache.getQueryState(entry.queryKey);
    if (mine?.status === "success" && mine.dataUpdatedAt >= entry.updatedAt) continue;
    cache.setQueryData(entry.queryKey, entry.data, { updatedAt: entry.updatedAt });
  }
}

// `local` is this installation: its host and its openScreen. `cache`, this installation's query
// cache, is handed over when another copy opens the screen.
export function openOn(target: string, input: ScreenInput, local: { host: string; openScreen: OpenScreen }, cache?: QueryClient) {
  const here = ownHostId() ?? local.host;
  const there = target === here ? null : openerFor(target);
  const plan = planOpen(target, here, there !== null, input);
  if (plan.via === "there" && there) {
    try {
      if (cache) handOff(target, cache);
      there(plan.input);
      return;
    } catch (error) {
      handoffs().delete(target);
      console.warn("[multica] couldn't open the screen on its own host; opening it here", error);
      local.openScreen(planOpen(target, here, false, input).input);
      return;
    }
  }
  local.openScreen(plan.input);
}

// openOn for a component: this installation's host (the screen's), its openScreen and its cache.
export function useOpenOn(openScreen: OpenScreen, host: string): (target: string, input: ScreenInput) => void {
  const cache = useQueryClient();
  const sidebarNavigation = useContext(SidebarTicketNavigation);
  return useCallback((target: string, input: ScreenInput) => {
    if (sidebarNavigation) sidebarNavigation(target, input, advancing);
    else openOn(target, input, { host, openScreen }, cache);
  }, [sidebarNavigation, openScreen, host, cache]);
}

// For a component under a ScreenRoot: `open` on a host, and `openBoard`, the board on its host.
export function useOpener(openScreen: OpenScreen): { open(target: string, input: ScreenInput): void; openBoard(): void; here: string } {
  const hosts = useShownHosts();
  const open = useOpenOn(openScreen, hosts.screenHost);
  return { open, openBoard: () => open(hosts.board.hostId, { screenId: "board", params: { section: "board" } }), here: hosts.screenHost };
}
