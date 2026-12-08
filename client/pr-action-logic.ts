// Pure helpers behind the merge box and the people/labels editor.
import type { MergeMethod, PrOp, PrPage } from "../shared/contracts.ts";
import type { ActionName, Verdict } from "../shared/pr-rules.ts";

export type MergeMode = "now" | "admin" | "auto";

export const METHOD_LABEL: Record<MergeMethod, string> = {
  merge: "Create a merge commit",
  squash: "Squash and merge",
  rebase: "Rebase and merge",
};

const MODE_RULE: Record<MergeMode, ActionName> = { now: "merge", admin: "admin_merge", auto: "auto_merge" };

export const MODE_LABEL: Record<MergeMode, string> = {
  now: "Merge now",
  admin: "Merge as admin, bypassing the branch rules",
  auto: "Merge automatically when the requirements pass",
};

export interface ModeChoice {
  mode: MergeMode;
  verdict: Verdict;
}

// Every mode with whether it can run. The default is the first one that can: a plain merge when it
// is mergeable, otherwise auto-merge (wait for the checks), otherwise an admin merge.
export function mergeModes(verdicts: Record<ActionName, Verdict>): { choices: ModeChoice[]; preferred: MergeMode | null } {
  const choices = (["now", "auto", "admin"] as MergeMode[]).map((mode) => ({ mode, verdict: verdicts[MODE_RULE[mode]] }));
  return { choices, preferred: choices.find((c) => c.verdict.ok)?.mode ?? null };
}

export function mergeButtonLabel(method: MergeMethod, mode: MergeMode): string {
  const base = METHOD_LABEL[method];
  if (mode === "auto") return `Enable auto-merge (${method})`;
  if (mode === "admin") return `${base} as admin`;
  return base;
}

function diff(before: string[], after: string[]) {
  return { add: after.filter((x) => !before.includes(x)), remove: before.filter((x) => !after.includes(x)) };
}

export interface EditChoice {
  title: string;
  body: string;
  assignees: string[];
  reviewers: string[];
  // People who already reviewed and should be asked again.
  rerequest: string[];
  labels: string[];
}

export function initialChoice(pr: PrPage["pr"]): EditChoice {
  return { title: pr.title, body: pr.body, assignees: [...pr.assignees], reviewers: [...pr.reviewRequests], rerequest: [], labels: pr.labels.map((l) => l.name) };
}

// One `gh pr edit` for everything that changed, or null when nothing did.
export function editOp(pr: PrPage["pr"], choice: EditChoice): Extract<PrOp, { kind: "edit" }> | null {
  const assignees = diff(pr.assignees, choice.assignees);
  const reviewers = diff(pr.reviewRequests, choice.reviewers);
  const labels = diff(
    pr.labels.map((l) => l.name),
    choice.labels,
  );
  const addReviewers = [...new Set([...reviewers.add, ...choice.rerequest.filter((login) => !pr.reviewRequests.includes(login))])];
  const title = choice.title.trim() && choice.title.trim() !== pr.title ? choice.title.trim() : null;
  const body = choice.body !== pr.body ? choice.body : null;
  const op = {
    kind: "edit" as const,
    title,
    body,
    addAssignees: assignees.add,
    removeAssignees: assignees.remove,
    addReviewers,
    removeReviewers: reviewers.remove,
    addLabels: labels.add,
    removeLabels: labels.remove,
  };
  const changed = title !== null || body !== null || [op.addAssignees, op.removeAssignees, op.addReviewers, op.removeReviewers, op.addLabels, op.removeLabels].some((list) => list.length > 0);
  return changed ? op : null;
}

export function toggle(list: string[], value: string): string[] {
  return list.includes(value) ? list.filter((x) => x !== value) : [...list, value];
}

// People who reviewed and aren't currently asked to review: they can be re-requested.
export function pastReviewers(page: Pick<PrPage, "pr" | "reviews" | "viewer">): string[] {
  return [...new Set(page.reviews.filter((r) => r.state !== "PENDING").map((r) => r.author))].filter((login) => !page.pr.reviewRequests.includes(login) && login !== page.pr.author && login !== page.viewer.login);
}

// The reviews that can be dismissed: each reviewer's latest approval or change request.
export function dismissableReviewIds(page: Pick<PrPage, "latestReviews">): Set<string> {
  return new Set(page.latestReviews.filter((r) => r.state === "APPROVED" || r.state === "CHANGES_REQUESTED").map((r) => r.id));
}

// Narrow a filter over a list of logins or label names, keeping the chosen ones visible.
export function filterOptions(options: string[], chosen: string[], query: string): string[] {
  const q = query.trim().toLowerCase();
  const all = [...new Set([...chosen, ...options])];
  return q ? all.filter((x) => x.toLowerCase().includes(q) || chosen.includes(x)) : all;
}
