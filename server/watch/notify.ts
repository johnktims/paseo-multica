import { commentEnds, currentUserId } from "../inbox-events.ts";
import { issueStore } from "../issue-store.ts";
import { connectionKey } from "../connection.ts";
import type { PluginServerContext } from "@getpaseo/plugin/server";
import { DEFAULT_PUSH_KINDS, pushSettings, type PushPrefs } from "../../shared/contracts.ts";
import { runMultica } from "../cli.ts";
import type { RawIssue } from "../issues.ts";
import type { SnapshotHook } from "./live.ts";
import { SeenKeys } from "./stream-events.ts";
import { newUnread, planPushes, pushKind, pushMessage, summaryMessage, type PushFrom, type PushMessage, type TicketInfo } from "./push.ts";

type IssueGet = (args: string[]) => Promise<unknown>;

// The push settings and Paseo's notifications, shared by the Multica watchers and the local
// connection's hooks (local-push.ts). The rate limit is shared: Paseo limits the plugin, not a
// connection.
export interface PushSender {
  prefs(): Promise<PushPrefs>;
  // False when Paseo rate-limited it (the caller stops for this round).
  send(message: PushMessage): Promise<boolean>;
  rateLimited(): boolean;
}

export function pushSender(server: Pick<PluginServerContext, "registerSettings" | "notifications">): PushSender {
  const settings = server.registerSettings(pushSettings);
  let rateLimitedUntil = 0;
  return {
    async prefs() {
      const state = await settings.read().catch(() => null);
      return state?.status === "ready" ? state.values : { enabled: true, onlyNeedsMe: true, kinds: DEFAULT_PUSH_KINDS };
    },
    async send(message) {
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
    },
    rateLimited: () => Date.now() < rateLimitedUntil,
  };
}

// Phone push for new inbox items, run after every poll of every connection's watcher (inside that
// connection, so `issue get` asks the right instance). The only extra calls are `issue get` per
// ticket pushed.
export function pushHook(server: Pick<PluginServerContext, "registerSettings" | "notifications">, issueGet: IssueGet = runMultica, sender: PushSender = pushSender(server)): SnapshotHook {
  const { prefs, send } = sender;

  async function ticket(issueId: string): Promise<TicketInfo | null> {
    const issue = (await issueGet(["issue", "get", issueId]).catch(() => null)) as RawIssue | null;
    return issue ? { identifier: issue.identifier, title: issue.title } : null;
  }

  // Pushed already, by connection and Multica id: a poll and a stream refresh (issue #134) both
  // compare snapshots, and whichever sees an item first pushes it; the other never does.
  const pushed = new SeenKeys(2_000);

  return async (previous, next, source) => {
    const fresh = newUnread(previous, next).filter((notification) => pushed.add(`${source.connection.id}|${notification.id}`));
    if (fresh.length === 0) return;
    const from: PushFrom = { connection: source.connection.id, label: source.connectionCount > 1 ? source.connection.label : null };
    const where = source.connectionCount > 1 ? ` (${source.connection.label})` : "";
    const current = await prefs();
    if (!current.enabled) {
      console.log(`[multica] push off: skipped ${fresh.length} new item(s)${where}`);
      return;
    }
    if (sender.rateLimited()) {
      console.log(`[multica] push skipped for ${fresh.length} item(s)${where}: rate limited a moment ago`);
      return;
    }
    const kinds = new Set(current.kinds);
    for (const notification of fresh) {
      if (!kinds.has(pushKind(notification))) console.log(`[multica] push skipped ${notification.id}: ${pushKind(notification)} (${notification.type ?? "no type"}) is switched off`);
    }
    const candidates = current.onlyNeedsMe === false ? [] : fresh.filter((item) => kinds.has(pushKind(item)));
    const [end, me] = await Promise.all([
      commentEnds(candidates),
      candidates.some((item) => item.type === "assignee_changed" || item.type === "reassigned") ? currentUserId().catch(() => null) : null,
    ]);
    const plan = planPushes(fresh, current, (item) => {
      const issue = issueStore.peek(connectionKey(), item.issue_id!);
      return { status: issue?.status_category, assignedToMe: !!me && issue?.assignee_id === me, end: end(item) };
    });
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
