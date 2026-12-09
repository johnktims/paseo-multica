import type { ActivityState, IssueCard } from "../shared/contracts.ts";

export type Activity = NonNullable<IssueCard["activity"]>;

// The agent run on a ticket. Uses the server's `activity` when it sends one; older servers only
// send `active`, which can't tell queued from running, so that counts as running by the assignee.
export function activityOf(card: Pick<IssueCard, "activity" | "active" | "assigneeId" | "assigneeName" | "assigneeType">): Activity | null {
  if (card.activity) return card.activity;
  if (!card.active) return null;
  return card.assigneeType === "agent" && card.assigneeId
    ? { state: "running", agentId: card.assigneeId, agentName: card.assigneeName ?? undefined }
    : { state: "running" };
}

export function isWorking(card: Parameters<typeof activityOf>[0]): boolean {
  return activityOf(card)?.state === "running";
}

// Blocked on the owner (issue #96): a pending permission on a local connection.
export function isWaiting(card: Parameters<typeof activityOf>[0]): boolean {
  return activityOf(card)?.state === "waiting";
}

// What the Working view, the rail's "Working N" and the board's chip count: an agent running, or
// one that would be running but for you. Queued tickets show in the Working list but aren't counted.
export function isBusy(card: Parameters<typeof activityOf>[0]): boolean {
  const state = activityOf(card)?.state;
  if (!state) return false;
  switch (state) {
    case "running":
    case "waiting":
      return true;
    case "queued":
      return false;
    default:
      return unhandled(state, false);
  }
}

// The badge's words for each state.
export function activityText(state: ActivityState): string {
  switch (state) {
    case "running":
      return "Working";
    case "queued":
      return "Queued";
    case "waiting":
      return "Waiting on you";
    default:
      return unhandled(state, "Queued");
  }
}

// The ticket header chip: "Builder is working", "Builder is waiting on you".
export function activityPhrase(state: ActivityState, agentName: string | undefined): string {
  const who = agentName ?? "An agent";
  switch (state) {
    case "running":
      return `${who} is working`;
    case "queued":
      return `${who} is queued`;
    case "waiting":
      return `${who} is waiting on you`;
    default:
      return unhandled(state, `${who} is queued`);
  }
}

// Where a ticket sorts in the Working list: waiting on you first, then working, then queued.
export function activityRank(state: ActivityState | undefined): number {
  if (!state) return 3;
  switch (state) {
    case "waiting":
      return 0;
    case "running":
      return 1;
    case "queued":
      return 2;
    default:
      return unhandled(state, 2);
  }
}

// The type checker makes every switch name each state; should one slip through at run time (a
// newer server), it is drawn like queued.
function unhandled<T>(_state: never, fallback: T): T {
  return fallback;
}

// What an avatar circle shows: an emoji or symbol as is, otherwise up to two initials.
export function initials(name: string | null | undefined): string {
  const trimmed = (name ?? "").trim();
  if (!trimmed) return "?";
  const first = [...trimmed][0]!;
  if (!/[\p{L}\p{N}]/u.test(first)) return first;
  const words = trimmed.split(/\s+/).filter((word) => /[\p{L}\p{N}]/u.test(word));
  const letters = words.length > 1 ? [words[0]!, words[1]!].map((word) => [...word][0]) : [[...trimmed][0]];
  return letters.join("").toUpperCase();
}
