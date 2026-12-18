// The phone's sidebar reader's stack (SWE-1662), kept free of React Native so it can be tested.
import type { PluginOpenScreenInput, PluginScreenParams } from "@getpaseo/plugin/client";
import type { ShownTicket } from "./open-on";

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
