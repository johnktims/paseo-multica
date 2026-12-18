// What the settings say about local agents (Settings → Plugins → Multica): which tools a local
// connection gives an agent (server/agent-tools.ts) and how a local agent's events reach the phone
// (server/watch/local-push.ts, server/local-inbox.ts, server/watch/notify.ts). Words only: the
// rules live on the server, and these explain them. Pure, so tests pin the text to the rules.
import type { PushKind, PushPrefs } from "../shared/contracts.ts";

// What the settings know about local tickets on this host, from two answers kept apart: Paseo's
// support (can the plugin read its workspaces, has it agent hooks) and the host's connection list
// (is the default local, is any connection local). `checking`: an answer hasn't come yet;
// `unknown`: one failed (Check again asks once more). A failed list never waits on the other answer.
export type LocalScope = "checking" | "unknown" | "default" | "saved" | "local-unavailable" | "no-hooks" | "remote-only" | "unavailable";

export type Answer<T> = "checking" | "unknown" | T;
export type Support = { available: boolean; reason: string | null; hooks?: boolean };
export type ConnectionFacts = { defaultLocal: boolean; anyLocal: boolean };

// `savedLocal` overrides the list's answer where the screen has the saved connections at hand
// (Connections, which changes them).
export function localScope(support: Answer<Support>, list: Answer<ConnectionFacts>, savedLocal?: boolean): LocalScope {
  if (support === "unknown" || list === "unknown") return "unknown";
  if (support === "checking" || list === "checking") return "checking";
  const local = list.defaultLocal || (savedLocal ?? list.anyLocal);
  if (!local) return support.available ? "remote-only" : "unavailable";
  if (!support.available) return "local-unavailable";
  if (support.hooks === false) return "no-hooks";
  return list.defaultLocal ? "default" : "saved";
}

// Whether agents get the tools and local agents' events are pushed.
export const localWorks = (scope: LocalScope) => scope === "default" || scope === "saved";

const reasonOf = (reason: string | null) => (reason ? ` ${reason}` : "");

// One line on Connections saying whether agents on this host get the tools, and why.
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
    case "local-unavailable":
      return `Local (Paseo) is set up, but this host's Paseo doesn't let the plugin read its workspaces, so the tools answer agents with an error.${reasonOf(reason)}`;
    case "no-hooks":
      return "Off. Local (Paseo) is set up, but this host's Paseo has no agent hooks, so agents get no tools. Updating Paseo adds them.";
    case "remote-only":
      return "Off. This host shows Multica only; add Local (Paseo) below to give agents these tools. Agents on a Multica server use the multica CLI instead.";
    case "unavailable":
      return `Off. This host's Paseo doesn't let the plugin read its workspaces, so it can't show local tickets.${reasonOf(reason)}`;
  }
}

// The same line on Notifications: whether local agents' events can be pushed at all. Null when
// they can (the routes below say which are).
export function localPushText(scope: LocalScope, reason: string | null = null): string | null {
  switch (scope) {
    case "default":
    case "saved":
      return null;
    case "checking":
      return "Checking this host's Paseo…";
    case "unknown":
      return "Couldn't ask this host whether it has a local connection. Check again, or reopen this screen.";
    case "remote-only":
      return "Nothing is pushed for local agents: this host has no Local (Paseo) connection. Add it under Connections. Multica's own items follow the switches above.";
    case "unavailable":
      return `Nothing is pushed for local agents: this host's Paseo doesn't let the plugin read its workspaces, so it has no local connection.${reasonOf(reason)}`;
    case "local-unavailable":
      return `Nothing is pushed for local agents: Local (Paseo) is set up, but this host's Paseo doesn't let the plugin read its workspaces.${reasonOf(reason)}`;
    case "no-hooks":
      return "Nothing is pushed for local agents: this host's Paseo has no agent hooks. Their events still show in the Inbox. Updating Paseo adds them.";
  }
}

// The three tools (server/agent-tools.ts), in the words a person needs.
export const LOCAL_TOOLS = [
  { label: "Set ticket status", hint: "Moves the workspace's ticket on the board. \"auto\" hands it back to the status its activity gives it." },
  { label: "Add a note", hint: "Adds a comment to that ticket, shown as from the agent (by its provider's name)." },
  { label: "Create a ticket", hint: "Adds a draft to Todo in the same project with no agent assigned, so nothing starts." },
] as const;

export const LOCAL_TOOLS_SCOPE =
  "Given to an agent you open in one of this host's workspaces, bound to that workspace's ticket. Chats and background agents don't get them. Opening an agent changes nothing on its own: only the agent's tool calls do, and the board shows them like your own edits.";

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
