import type { PluginServerContext } from "@getpaseo/plugin/server";
import { DEFAULT_PUSH_KINDS, pushSettings, type PushPrefs } from "../../shared/contracts.ts";
import { runMultica } from "../cli.ts";
import type { RawIssue } from "../issues.ts";
import type { SnapshotHook } from "./live.ts";
import { newUnread, planPushes, pushKind, pushMessage, summaryMessage, type PushFrom, type PushMessage, type TicketInfo } from "./push.ts";

type IssueGet = (args: string[]) => Promise<unknown>;

// Phone push for new inbox items, run after every poll of every connection's watcher (inside that
// connection, so `issue get` asks the right instance). The only extra calls are `issue get` per
// ticket pushed. The rate limit is shared: Paseo limits the plugin, not a connection.
export function pushHook(server: Pick<PluginServerContext, "registerSettings" | "notifications">, issueGet: IssueGet = runMultica): SnapshotHook {
  const settings = server.registerSettings(pushSettings);
  let rateLimitedUntil = 0;

  async function prefs(): Promise<PushPrefs> {
    const state = await settings.read().catch(() => null);
    return state?.status === "ready" ? state.values : { enabled: true, kinds: DEFAULT_PUSH_KINDS };
  }

  async function ticket(issueId: string): Promise<TicketInfo | null> {
    const issue = (await issueGet(["issue", "get", issueId]).catch(() => null)) as RawIssue | null;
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

  return async (previous, next, source) => {
    const fresh = newUnread(previous, next);
    if (fresh.length === 0) return;
    const from: PushFrom = { connection: source.connection.id, label: source.connectionCount > 1 ? source.connection.label : null };
    const where = source.connectionCount > 1 ? ` (${source.connection.label})` : "";
    const current = await prefs();
    if (!current.enabled) {
      console.log(`[multica] push off: skipped ${fresh.length} new item(s)${where}`);
      return;
    }
    if (Date.now() < rateLimitedUntil) {
      console.log(`[multica] push skipped for ${fresh.length} item(s)${where}: rate limited a moment ago`);
      return;
    }
    const kinds = new Set(current.kinds);
    for (const notification of fresh) {
      if (!kinds.has(pushKind(notification))) console.log(`[multica] push skipped ${notification.id}: ${pushKind(notification)} (${notification.type ?? "no type"}) is switched off`);
    }
    const plan = planPushes(fresh, current);
    if (plan.kind === "none") return;
    if (plan.kind === "summary") {
      await send(summaryMessage(plan.notifications, from));
      return;
    }
    for (const notification of plan.notifications) {
      if (!(await send(pushMessage(notification, await ticket(notification.issue_id!), from)))) return;
    }
  };
}
