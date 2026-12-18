// What the settings say about local agents (Settings → Plugins → Multica): which tools a local
// connection gives an agent (server/agent-tools.ts) and how a local agent's events reach the phone
// (server/watch/local-push.ts, server/local-inbox.ts, server/watch/notify.ts). Words only: the
// rules live on the server, and these explain them. Pure, so tests pin the text to the rules.
import type { PushKind, PushPrefs } from "../shared/contracts.ts";

// What the Connections screen knows about local tickets on this host. `checking`: the host hasn't
// answered yet; `unknown`: it didn't answer (Check again asks once more).
export type LocalScope = "checking" | "unknown" | "default" | "saved" | "saved-unavailable" | "remote-only" | "unavailable";

export function localScope(support: { available: boolean } | "checking" | "unknown", defaultLocal: boolean | null, savedLocal: boolean): LocalScope {
  if (support === "checking" || defaultLocal === null) return support === "unknown" ? "unknown" : "checking";
  if (support === "unknown") return "unknown";
  if (defaultLocal) return "default";
  if (savedLocal) return support.available ? "saved" : "saved-unavailable";
  return support.available ? "remote-only" : "unavailable";
}

// One line saying whether agents on this host get the tools, and why.
export function localScopeText(scope: LocalScope, reason: string | null = null): string {
  switch (scope) {
    case "checking":
      return "Checking this host's Paseo…";
    case "unknown":
      return "Couldn't ask this host whether it can show local tickets. Check again, or reopen this screen.";
    case "default":
      return "On. Multica isn't set up on this host, so the default connection is Local (Paseo).";
    case "saved":
      return "On. Local (Paseo) is saved on this host.";
    case "saved-unavailable":
      return `Local (Paseo) is saved, but this host's Paseo doesn't let the plugin read its workspaces, so the tools answer agents with an error.${reason ? ` ${reason}` : ""}`;
    case "remote-only":
      return "Off. This host shows Multica only; add Local (Paseo) below to give agents these tools. Agents on a Multica server use the multica CLI instead.";
    case "unavailable":
      return `Off. This host's Paseo doesn't let the plugin read its workspaces, so it can't show local tickets.${reason ? ` ${reason}` : ""}`;
  }
}

// The three tools (server/agent-tools.ts), in the words a person needs.
export const LOCAL_TOOLS = [
  { label: "Set ticket status", hint: "Moves the workspace's ticket on the board. \"auto\" hands it back to the status its activity gives it." },
  { label: "Add a note", hint: "Adds a comment to that ticket, shown as from the agent (by its provider's name)." },
  { label: "Create a ticket", hint: "Adds a draft to Todo in the same project with no agent assigned, so nothing starts." },
] as const;

export const LOCAL_TOOLS_SCOPE =
  "Given to an agent you open in one of this host's workspaces, bound to that workspace's ticket. Chats and background agents don't get them, and a Paseo without agent hooks offers none. Opening an agent changes nothing on its own: only the agent's tool calls do, and the board shows them like your own edits.";

// ---- Notifications ----

// A local agent's event and the switch that covers it (server/local-inbox.ts pushKindOf).
export const LOCAL_ROUTES: readonly { event: string; kind: PushKind; switchLabel: string; routine?: true }[] = [
  { event: "A question or a permission", kind: "agent_waiting", switchLabel: "Agents waiting on you" },
  { event: "A failed turn", kind: "task_failed", switchLabel: "Failed runs" },
  { event: "A routine finish", kind: "agent_comment", switchLabel: "Comments from agents", routine: true },
];

// Whether a route pushes under these settings, in a few words (server/watch/local-push.ts skipReason).
export function routeState(prefs: Pick<PushPrefs, "enabled" | "kinds" | "onlyNeedsMe">, route: Pick<(typeof LOCAL_ROUTES)[number], "kind" | "switchLabel" | "routine">): string {
  if (!prefs.enabled) return "Not pushed: notifications are off.";
  if (!prefs.kinds.includes(route.kind)) return `Not pushed: ${route.switchLabel} is off.`;
  if (route.routine && prefs.onlyNeedsMe !== false) return `Not pushed while Only what needs me is on (one that leaves the ticket Blocked still is, under ${route.switchLabel}).`;
  return `Pushed, under ${route.switchLabel}.`;
}

export const ROUTING_NOTES = [
  {
    label: "Where they come from",
    hint: "This host sends them. Multica connections' items come from a watcher reading each instance's inbox; a local connection's come from Paseo's agent hooks the moment a turn ends or asks for permission.",
  },
  {
    label: "Where they go",
    hint: "To your phone through Paseo, for every connection on this host and every device it pushes to. With more than one connection the title starts with the connection's name. A tap opens that ticket.",
  },
  {
    label: "Permissions",
    hint: "A push only says an agent is waiting. Allow or Deny stays on the ticket, for you to decide there.",
  },
  {
    label: "Never pushed",
    hint: "Chats, turns you or Paseo stopped, background agents, and anything already read, archived or snoozed. Each event is pushed once.",
  },
  {
    label: "Missed one?",
    hint: "Everything still lands in the Inbox. Paseo limits how often the plugin pushes, and a burst over the limit is dropped for a minute rather than sent late, so check the Inbox after a busy spell or with pushes off.",
  },
] as const;
