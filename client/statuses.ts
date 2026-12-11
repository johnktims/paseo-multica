const CATEGORY_ORDER = ["backlog", "todo", "in_progress", "in_review", "blocked", "done", "cancelled"];

export interface WorkflowStatus {
  key: string;
  name: string;
  category: string;
  position: number;
}

export function orderStatuses<T extends WorkflowStatus>(statuses: T[]): T[] {
  const rank = (category: string) => {
    const index = CATEGORY_ORDER.indexOf(category);
    return index < 0 ? CATEGORY_ORDER.length : index;
  };
  return [...statuses].sort((a, b) => rank(a.category) - rank(b.category) || a.position - b.position);
}

export function statusForColumn(statuses: WorkflowStatus[], category: string): string | null {
  return orderStatuses(statuses).find((status) => status.category === category)?.key ?? null;
}

// The create form's note under the assignee (issue #154): an agent assigned to a new ticket starts on
// it at once unless the ticket starts in Backlog, on Multica (as its own create dialog says) and on a
// local connection alike. No status picked means Multica's default, Todo.
export function agentStartNote(agentName: string | null | undefined, statusCategory: string | null | undefined): string | null {
  if (!agentName || statusCategory === "backlog") return null;
  return `${agentName} starts working on it when you create it.`;
}
