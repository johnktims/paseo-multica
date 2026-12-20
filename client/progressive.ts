// Long lists drawn a part at a time (performance round 3): a ticket thread of hundreds of comments or
// a chat of hundreds of messages took one task of a second or more to draw in full. The part the page
// opens on draws first (the top of a ticket, or the newest end when it opens at the latest update and
// always in a chat), then the rest joins it in small steps while the page is idle, each sized to take
// about STEP_TARGET_MS, until the whole list is drawn. Short lists draw in full at once.
//
// The window is kept by item id, not by count, so an item arriving at the end (a live comment) never
// shifts what is drawn: a window from the end keeps its first item and simply grows by the new one; a
// window from the start leaves new items to the fill. Items joining above what is on screen don't move
// it: browsers keep the scroll anchored to what is in view, and the ticket page keeps its anchor
// (client/auto-scroll.ts) on phones.
import { useEffect, useRef, useState } from "react";

// Lists this long or shorter draw at once (unless their weight says otherwise, firstEdge).
export const PROGRESSIVE_MIN = 30;
// What the first draw holds: a screen and more of comments or messages.
export const PROGRESSIVE_FIRST = 12;
// Each step aims at this much work, so no step makes a long task (50 ms).
export const STEP_TARGET_MS = 24;
const MAX_STEP = 40;

export type WindowFrom = "start" | "end" | "all";

export interface ListWindow {
  // Indices drawn, inclusive.
  first: number;
  last: number;
  // Every item is drawn (the fill is over).
  complete: boolean;
}

// The indices drawn for `ids` with its edge item `edge` (the first drawn from the end, the last drawn
// from the start); null edge (firstEdge's answer for a short list): everything.
export function windowOf(ids: readonly string[], from: WindowFrom, edge: string | null): ListWindow {
  const all = { first: 0, last: ids.length - 1, complete: true };
  if (from === "all" || edge === null) return all;
  const at = ids.indexOf(edge);
  if (at < 0) return all;
  return from === "end" ? { first: at, last: ids.length - 1, complete: at === 0 } : { first: 0, last: at, complete: at === ids.length - 1 };
}

// The edge to start from, or null to draw everything. The first draw holds PROGRESSIVE_FIRST items,
// or fewer when `weightOf` (the item at an index, in plain comments' worth) says they cost more: a
// comment with a long code block draws many times the nodes of a plain one, and a ticket opened again
// draws its first window in the same frame as its title. It always holds at least one item. With
// weights, a short list draws at once only when it weighs no more than PROGRESSIVE_MIN plain items
// (a first page of 18 comments full of code blocks is a long list).
export function firstEdge(ids: readonly string[], from: WindowFrom, weightOf?: (index: number) => number): string | null {
  if (from === "all") return null;
  const weight = (index: number) => (weightOf ? weightOf(index) : 1);
  if (ids.length <= PROGRESSIVE_MIN) {
    if (!weightOf) return null;
    let all = 0;
    for (let index = 0; index < ids.length && all <= PROGRESSIVE_MIN; index++) all += weight(index);
    if (all <= PROGRESSIVE_MIN) return null;
  }
  // Items join while they fit; the first always does.
  let total = 0;
  if (from === "end") {
    let at = ids.length;
    while (at > Math.max(0, ids.length - PROGRESSIVE_FIRST) && (at === ids.length || total + weight(at - 1) <= PROGRESSIVE_FIRST)) total += weight(--at);
    return at === 0 ? null : ids[at]!;
  }
  let at = -1;
  while (at < Math.min(ids.length, PROGRESSIVE_FIRST) - 1 && (at === -1 || total + weight(at + 1) <= PROGRESSIVE_FIRST)) total += weight(++at);
  return at === ids.length - 1 ? null : ids[at]!;
}

// The edge after one more step of `step` items, or null once that reaches the end of the list.
export function nextEdge(ids: readonly string[], from: WindowFrom, edge: string | null, step: number): string | null {
  const shown = windowOf(ids, from, edge);
  if (shown.complete) return null;
  if (from === "end") return shown.first - step <= 0 ? null : ids[shown.first - step]!;
  return shown.last + step >= ids.length - 1 ? null : ids[shown.last + step]!;
}

// How many items the next step adds, from how long the last one took.
export function nextStep(step: number, tookMs: number): number {
  if (tookMs <= 0) return Math.min(MAX_STEP, step * 2);
  return Math.max(1, Math.min(MAX_STEP, Math.round((step * STEP_TARGET_MS) / tookMs)));
}

interface IdleDeadline {
  didTimeout: boolean;
  timeRemaining(): number;
}

// How many items a step of `budgetMs` draws, at the rate of a full step of `step` items.
export function stepFor(step: number, budgetMs: number): number {
  return Math.max(1, Math.min(step, Math.floor((step * budgetMs) / STEP_TARGET_MS)));
}

const idleGlobal = globalThis as { requestIdleCallback?: (callback: (deadline?: IdleDeadline) => void, options?: { timeout: number }) => number; cancelIdleCallback?: (handle: number) => void };
const clock = () => (globalThis as { performance?: { now(): number } }).performance?.now() ?? Date.now();

// The window to draw of `ids`, growing while idle. `listKey` starts it again (another ticket or chat);
// `from` "all" draws everything at once (a link to one comment needs it drawn); while `active` is
// false the window keeps what it has and waits. `weightOf` sizes the first draw (firstEdge).
export function useProgressiveWindow(ids: readonly string[], from: WindowFrom, listKey: string, active = true, weightOf?: (index: number) => number): ListWindow {
  const [state, setState] = useState<{ key: string; from: WindowFrom; edge: string | null; started: boolean }>(() => ({ key: listKey, from, edge: null, started: false }));
  let current = state;
  if (current.key !== listKey || (from === "all" && current.from !== "all")) current = { key: listKey, from, edge: null, started: false };
  // The first draw that has items picks the edge.
  if (!current.started && ids.length > 0) current = { ...current, edge: firstEdge(ids, current.from, weightOf), started: true };
  if (current !== state) setState(current);
  const step = useRef(PROGRESSIVE_FIRST);
  const latestIds = useRef(ids);
  latestIds.current = ids;
  const askedAt = useRef(0);
  const asked = useRef(0);
  const shown = windowOf(ids, current.from, current.edge);
  useEffect(() => {
    // How long the step just drawn took, from the request to this effect after its commit.
    if (askedAt.current) {
      step.current = nextStep(asked.current, clock() - askedAt.current);
      askedAt.current = 0;
    }
    if (shown.complete || !active) return;
    const run = (budgetMs: number) => {
      asked.current = stepFor(step.current, budgetMs);
      askedAt.current = clock();
      setState((prev) => (prev.key === current.key ? { ...prev, edge: nextEdge(latestIds.current, prev.from, prev.edge, asked.current) } : prev));
    };
    if (idleGlobal.requestIdleCallback && idleGlobal.cancelIdleCallback) {
      // A step fits the idle period it lands in: while the page scrolls the periods are what is left
      // of a frame, and a full step there would drop one.
      const handle = idleGlobal.requestIdleCallback((deadline) => run(deadline && !deadline.didTimeout ? deadline.timeRemaining() : STEP_TARGET_MS), { timeout: 500 });
      return () => idleGlobal.cancelIdleCallback!(handle);
    }
    const timer = setTimeout(() => run(STEP_TARGET_MS), 16);
    return () => clearTimeout(timer);
  }, [current.key, current.edge, shown.complete, active, ids.length]);
  return shown;
}
