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
