import type { PluginServerContext } from "@getpaseo/plugin/server";
import { pushSettings, type PushMode } from "../../shared/contracts.ts";
import { multicaApi } from "../api.ts";
import { runMultica } from "../cli.ts";
import { withSeverity, type RawIssue } from "../issues.ts";
import type { SnapshotHook } from "./live.ts";
import { newUnread, planPushes, pushMessage, summaryMessage, type PushMessage, type TicketInfo } from "./push.ts";

// Phone push for new inbox items, run after every watcher poll. Extra calls happen only when
// there is something new: GET /api/inbox for severities, and `issue get` per ticket pushed.
export function pushHook(server: PluginServerContext): SnapshotHook {
  const settings = server.registerSettings(pushSettings);
  let rateLimitedUntil = 0;

  async function mode(): Promise<PushMode> {
    const state = await settings.read().catch(() => null);
    return state?.status === "ready" ? state.values.mode : "action_required";
  }

  async function ticket(issueId: string): Promise<TicketInfo | null> {
    const issue = (await runMultica(["issue", "get", issueId]).catch(() => null)) as RawIssue | null;
    return issue ? { identifier: issue.identifier, title: issue.title } : null;
  }

  async function send(message: PushMessage): Promise<boolean> {
    try {
      const result = await server.notifications.send(message);
      console.log(`[multica] push "${message.title}" (${message.key}): ${result.status}`);
      if (result.status === "rate_limited") {
        // Dropped, not retried: Paseo refills one push every 6 s, and a retry loop would only add to it.
        rateLimitedUntil = Date.now() + 60_000;
        return false;
      }
    } catch (error) {
      console.error(`[multica] push "${message.title}" failed: ${(error as Error).message}`);
    }
    return true;
  }

  return async (previous, next) => {
    const fresh = newUnread(previous, next);
    if (fresh.length === 0) return;
    const current = await mode();
    if (current === "off") return;
    if (Date.now() < rateLimitedUntil) {
      console.log(`[multica] push skipped for ${fresh.length} item(s): rate limited a moment ago`);
      return;
    }
    const enriched = current === "all" ? fresh : withSeverity(fresh, await multicaApi("GET", "/api/inbox").catch(() => null));
    const plan = planPushes(enriched, current);
    if (plan.kind === "none") return;
    if (plan.kind === "summary") {
      await send(summaryMessage(plan.notifications));
      return;
    }
    for (const notification of plan.notifications) {
      if (!(await send(pushMessage(notification, await ticket(notification.issue_id!))))) return;
    }
  };
}
