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
};

export function actionText(from: string, kind: string): string {
  return `${from} ${VERBS[kind] ?? "updated it"}`;
}
