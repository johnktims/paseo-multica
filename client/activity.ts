import type { IssueCard } from "../shared/contracts.ts";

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
