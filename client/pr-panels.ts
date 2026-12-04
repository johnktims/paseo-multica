import type { PrActionInput, PrSummary } from "../shared/contracts.ts";

export type PanelKind = PrActionInput["action"] | "agent";

export const TITLES: Record<PanelKind, string> = {
  approve: "Approve",
  changes: "Request changes",
  admin_merge: "Admin merge",
  auto_on: "Turn on auto-merge",
  auto_off: "Turn off auto-merge",
  comment: "Comment on the PR",
  agent: "Tell the agent",
};

export const NEEDS_BODY: PanelKind[] = ["changes", "comment", "agent"];
export const TAKES_BODY: PanelKind[] = ["approve", "changes", "comment", "agent"];

export function availablePanels(pr: PrSummary, hasTicket: boolean): PanelKind[] {
  if (pr.state !== "OPEN") return hasTicket ? ["comment", "agent"] : ["comment"];
  return [
    ...(hasTicket ? (["agent"] as const) : []),
    "comment",
    "approve",
    "changes",
    ...(pr.canAdminMerge ? (["admin_merge"] as const) : []),
    ...(pr.canEnableAutoMerge ? (["auto_on"] as const) : []),
    ...(pr.canDisableAutoMerge ? (["auto_off"] as const) : []),
  ];
}

