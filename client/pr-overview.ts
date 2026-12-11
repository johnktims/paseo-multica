// What a pull request needs from its reader, first (issue #152): the facts that used to sit at the
// bottom of Conversation or behind other tabs (a conflict, failing checks, who is waiting on whom),
// worked out from the page. Pure, so it is tested; client/pr-overview-view.tsx draws it.
import type { PrPage } from "../shared/contracts.ts";
import { mergeBlocker } from "../shared/pr-rules.ts";

export type OverviewTone = "problem" | "waiting" | "ok";
export type OverviewTab = "conversation" | "files" | "checks";

export interface OverviewItem {
  id: "merge" | "checks" | "review" | "threads" | "pending";
  tone: OverviewTone;
  text: string;
  detail?: string;
  // The tab that shows more; the row opens it.
  tab?: OverviewTab;
}

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
const ORDER: Record<OverviewTone, number> = { problem: 0, waiting: 1, ok: 2 };

export function overview(page: PrPage): OverviewItem[] {
  const { pr, viewer } = page;
  if (pr.state !== "OPEN") return [];
  const items: OverviewItem[] = [];

  const conflicting = pr.mergeable === "CONFLICTING" || pr.mergeStateStatus === "DIRTY";
  if (conflicting) items.push({ id: "merge", tone: "problem", text: `Conflicts with ${pr.baseRef}`, detail: "Resolve them before it can merge." });
  else if (pr.isDraft) items.push({ id: "merge", tone: "waiting", text: "Draft", detail: "Mark it ready for review to request reviews." });
  else if (pr.mergeStateStatus === "BEHIND") items.push({ id: "merge", tone: "waiting", text: `Behind ${pr.baseRef}`, detail: "Update the branch before merging." });
  else if (!mergeBlocker(pr)) items.push({ id: "merge", tone: "ok", text: "Ready to merge" });

  const failed = page.checks.filter((c) => c.result === "failed").length;
  const pending = page.checks.filter((c) => c.result === "pending").length;
  if (failed > 0) items.push({ id: "checks", tone: "problem", text: `${failed} of ${plural(page.checks.length, "check")} failed`, tab: "checks" });
  else if (pending > 0) items.push({ id: "checks", tone: "waiting", text: `${pending} of ${plural(page.checks.length, "check")} still running`, tab: "checks" });
  else if (page.checks.length > 0) items.push({ id: "checks", tone: "ok", text: page.checks.length === 1 ? "Check passed" : `All ${page.checks.length} checks passed`, tab: "checks" });

  const asked = !viewer.isAuthor && pr.reviewRequests.includes(viewer.login) && !pr.isDraft;
  if (page.pendingReview) items.push({ id: "pending", tone: "waiting", text: `Your review is unfinished (${plural(page.pendingReview.comments, "comment")})`, detail: "Finish it to publish your comments." });
  else if (asked) items.push({ id: "review", tone: "problem", text: "Your review is requested" });
  else if (pr.reviewDecision === "CHANGES_REQUESTED") items.push({ id: "review", tone: "problem", text: "Changes requested", tab: "conversation" });
  else if (pr.reviewDecision === "APPROVED") items.push({ id: "review", tone: "ok", text: "Approved" });
  else if (pr.reviewDecision === "REVIEW_REQUIRED") items.push({ id: "review", tone: "waiting", text: "Review required" });

  const open = page.threads.filter((t) => !t.isResolved).length;
  if (open > 0) items.push({ id: "threads", tone: "waiting", text: `${plural(open, "unresolved thread")}`, tab: "files" });

  return items.map((item, index) => ({ item, index })).sort((a, b) => ORDER[a.item.tone] - ORDER[b.item.tone] || a.index - b.index).map(({ item }) => item);
}
