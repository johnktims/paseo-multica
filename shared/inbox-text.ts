// How an inbox item reads ("Ada replied"), shared by the inbox list and phone push.
const VERBS: Record<string, string> = {
  comment: "replied",
  mentioned: "mentioned you",
  status_changed: "changed the status",
  assigned: "assigned it to you",
  reassigned: "reassigned it",
  priority_changed: "changed the priority",
  due_date_changed: "changed the due date",
  review_requested: "asked for your review",
  // Multica's current type names (the ones above are older).
  new_comment: "replied",
  issue_assigned: "assigned it to you",
  unassigned: "unassigned you",
  assignee_changed: "reassigned it",
  reaction_added: "reacted",
  start_date_changed: "changed the start date",
  issue_created: "created it",
};

export function actionText(from: string, kind: string): string {
  if (kind === "task_failed") return `${from}'s run failed`;
  return `${from} ${VERBS[kind] ?? "updated it"}`;
}

const COMMENT_TYPES = new Set(["comment", "new_comment", "reply", "comment_reply"]);

const PHRASES: Record<string, string> = {
  mentioned: "Mentioned",
  assigned: "Assigned to you",
  issue_assigned: "Assigned to you",
  reassigned: "Reassigned",
  assignee_changed: "Reassigned",
  unassigned: "Unassigned you",
  reaction_added: "Reacted",
  start_date_changed: "Changed the start date",
  priority_changed: "Changed the priority",
  due_date_changed: "Changed the due date",
  review_requested: "Asked for your review",
  task_failed: "Run failed",
  task_completed: "Run completed",
  issue_created: "Created a ticket",
};

function oneLine(text: string): string {
  return text.replace(/\s+/g, " ").trim();
}

// Line 2 of an inbox row: the comment itself for comments, otherwise what happened
// ("Mentioned", "Assigned to you", "Set status to In Review", "Run failed").
export function previewText(kind: string, summary: string): string {
  const text = oneLine(summary);
  if (COMMENT_TYPES.has(kind)) return text || "Commented";
  if (kind === "status_changed") return text || "Changed the status";
  const phrase = PHRASES[kind];
  if (phrase) return phrase;
  return text || (kind ? oneLine(kind.replace(/_/g, " ")).replace(/^./, (c) => c.toUpperCase()) : "Updated");
}

// Agents store an emoji avatar as "emoji:🚀"; anything else (an image URL, nothing) falls back to initials.
export function emojiAvatar(avatarUrl: string | null | undefined): string | null {
  return avatarUrl?.startsWith("emoji:") ? avatarUrl.slice("emoji:".length) || null : null;
}
