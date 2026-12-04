export interface RawDetailsIssue {
  labels?: { id: string; name: string; color: string }[] | null;
  blocked_by?: { id: string; identifier: string; status: string; via?: string }[] | null;
  blocking?: { identifier: string; status: string }[] | null;
  due_date?: string | null;
  start_date?: string | null;
  stage?: number | null;
  creator_id?: string | null;
  created_at: string;
  updated_at: string;
  properties?: Record<string, unknown> | null;
}

export interface DetailsExtras {
  people: Map<string, string>;
  projectTitle: string | null;
  parent: { id: string; identifier: string; title: string } | null;
  subIssues: number;
  propertyNames: Map<string, string>;
}

function propertyValue(value: unknown): string | null {
  if (value === null || value === undefined || value === "") return null;
  if (Array.isArray(value)) return value.length ? value.map(String).join(", ") : null;
  if (typeof value === "object") return JSON.stringify(value);
  return String(value);
}

export function buildDetails(issue: RawDetailsIssue, extras: DetailsExtras) {
  return {
    labels: (issue.labels ?? []).map((label) => ({ id: label.id, name: label.name, color: label.color })),
    project: extras.projectTitle,
    parent: extras.parent,
    subIssues: extras.subIssues,
    blockedBy: (issue.blocked_by ?? []).map((item) => ({ id: item.id, identifier: item.identifier, status: item.status, manual: item.via === "manual" })),
    blocking: (issue.blocking ?? []).map((item) => ({ identifier: item.identifier, status: item.status })),
    dueDate: issue.due_date ?? null,
    startDate: issue.start_date ?? null,
    stage: issue.stage ?? null,
    createdBy: issue.creator_id ? (extras.people.get(issue.creator_id) ?? null) : null,
    createdAt: issue.created_at,
    updatedAt: issue.updated_at,
    properties: Object.entries(issue.properties ?? {}).flatMap(([key, value]) => {
      const text = propertyValue(value);
      return text === null ? [] : [{ name: extras.propertyNames.get(key) ?? key, value: text }];
    }),
  };
}
