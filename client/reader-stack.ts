// The phone's sidebar reader's stack (SWE-1662), kept free of React Native so it can be tested.
import type { PluginOpenScreenInput, PluginScreenParams } from "@getpaseo/plugin/client";
import type { ShownTicket } from "./open-on";
import { recordSource, sourceKey, type Source } from "./source-key.ts";

// What the phone's ticket reader shows: a ticket, with a pull request or a followed ticket link on
// top of it. Back takes one off; with none left the Inbox drawer shows again.
export interface ReaderEntry {
  screenId: "issue" | "pr";
  // What the entry's screen was opened with; it stays mounted with these.
  params: PluginScreenParams;
  // The ticket it shows after an in-place advance inside the screen (Next, Previous, the Inbox
  // queue): the top bar, "Back to …" and a pull request's Back to ticket go by this one.
  shown?: ShownTicket;
}

// The ticket an issue entry shows now.
export const shownIssueId = (entry: ReaderEntry) => entry.shown?.issueId ?? entry.params.issueId;

const sameTicket = (a: PluginScreenParams, b: PluginScreenParams) =>
  a.issueId === b.issueId && (a.host ?? "") === (b.host ?? "") && (a.connection ?? "") === (b.connection ?? "");

// Where an open from the reader goes. A queue advance (Next, Previous, Active, the Inbox's next row)
// swaps the ticket in place; a followed ticket link or a pull request goes on top; returning to the
// ticket just beneath (a pull request's Back to ticket) takes the top off. Anything else is not the
// reader's: it closes and Paseo opens it.
export function readerAfterOpen(stack: readonly ReaderEntry[], target: string, input: PluginOpenScreenInput, inPlace: boolean): ReaderEntry[] | null {
  const params: PluginScreenParams = { ...(input.params ?? {}), host: input.params?.host ?? target };
  if (input.screenId === "issue" && params.issueId) {
    const entry: ReaderEntry = { screenId: "issue", params };
    const below = stack[stack.length - 2];
    if (inPlace && stack.length) return [...stack.slice(0, -1), entry];
    if (below?.screenId === "issue" && sameTicket({ ...below.params, issueId: shownIssueId(below) }, params)) return stack.slice(0, -1);
    return [...stack, entry];
  }
  if (input.screenId === "pr" && params.repo && params.number) return [...stack, { screenId: "pr", params }];
  return null;
}

// An entry's ticket after an in-place advance inside it. Its params stay, so the screen keeps its
// queue, Priority progress and drafts.
export function readerAfterShown(stack: readonly ReaderEntry[], index: number, ticket: ShownTicket): ReaderEntry[] {
  const entry = stack[index];
  if (!entry || entry.screenId !== "issue") return stack as ReaderEntry[];
  const was = entry.shown;
  if (was && was.issueId === ticket.issueId && was.identifier === ticket.identifier && was.title === ticket.title) return stack as ReaderEntry[];
  const next = [...stack];
  next[index] = { ...entry, shown: ticket };
  return next;
}

// The ticket the reader shows (its topmost ticket, after any in-place advance): what a swipe left
// from the Inbox puts in the workspace (SWE-2401). Null with no ticket on the stack.
export function readerTicket(stack: readonly ReaderEntry[]): PluginScreenParams | null {
  for (let index = stack.length - 1; index >= 0; index--) {
    const entry = stack[index]!;
    if (entry.screenId !== "issue") continue;
    if (!entry.shown || entry.shown.issueId === entry.params.issueId) {
      return entry.shown ? { ...entry.params, identifier: entry.shown.identifier, title: entry.shown.title } : entry.params;
    }
    const { identifier: _identifier, title: _title, ...kept } = entry.params;
    return { ...kept, issueId: entry.shown.issueId, identifier: entry.shown.identifier, title: entry.shown.title };
  }
  return null;
}

// A ticket's full identity: host, connection (the default one normalized away) and issue. The
// workspace registers its tickets by it, and the sidebar remembers and looks up its swipe target by
// it, so the same issue id on two connections never counts as the same ticket.
export function ticketIdentity(source: Source, issueId: string): string {
  return `${sourceKey(source)}\n${issueId}`;
}

export function paramsIdentity(params: PluginScreenParams, screenHost: string): string | null {
  return params.issueId ? ticketIdentity(recordSource(params, screenHost), params.issueId) : null;
}
