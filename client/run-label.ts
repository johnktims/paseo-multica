import type { Run } from "../shared/contracts";

// What a run on the Agents page is about (issue #157): its ticket; a chat turn named by its chat; a
// Quick Create. Multica's chat and Quick Create tasks carry `issue_id: ""`, which once read "No issue".
export function runLabel(run: Run): string {
  if (run.chat) return `Chat: ${run.chat.title ?? `with ${run.agentName}`}`;
  if (run.quickCreate) return "Quick create";
  return `${run.issueIdentifier ?? "No ticket"}${run.issueTitle ? ` ${run.issueTitle}` : ""}`;
}
