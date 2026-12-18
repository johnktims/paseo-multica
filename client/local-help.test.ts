import assert from "node:assert/strict";
import { test } from "node:test";
import { ALL_PUSH_KINDS, DEFAULT_PUSH_KINDS, PUSH_KINDS, type PushPrefs } from "../shared/contracts.ts";
import { localTools, registerAgentTools } from "../server/agent-tools.ts";
import { pushKindOf, type LocalEvent, type LocalEventKind } from "../server/local-inbox.ts";
import { skipReason } from "../server/watch/local-push.ts";
import { LOCAL_ROUTES, LOCAL_TOOLS, localPushText, localScope, localScopeText, localWorks, routeState } from "./local-help.ts";

const LOCAL = { id: "paseo", label: "Local (Paseo)", type: "paseo" as const, profile: null, workspaceId: null };
const REMOTE = { id: "default", label: "Lumen", profile: null, workspaceId: null };

test("local tools: the settings name the tools the server gives, in its order", () => {
  const tools = localTools(null, LOCAL as never, { id: "agent-1", workspaceId: "wks-1", provider: "fake-agent" });
  assert.equal(tools.length, LOCAL_TOOLS.length);
  tools.forEach((tool, index) => assert.ok((tool as { title: string }).title.startsWith(LOCAL_TOOLS[index]!.label), `${(tool as { title: string }).title} vs ${LOCAL_TOOLS[index]!.label}`));
});

test("local tools: only a foreground agent in a workspace on a host with a local connection gets them", async () => {
  let hook: ((payload: { request: Record<string, unknown> }, context: { paseo: unknown }) => Promise<{ tools: unknown[] } | undefined>) | null = null;
  const open = async (connections: object[], request: Record<string, unknown>) => {
    registerAgentTools({ addHook: ((_name: string, handler: typeof hook) => ((hook = handler), () => {})) as never }, { list: async () => connections as never });
    return (await hook!({ request: { agentId: "a", provider: "fake-agent", tools: [], ...request } }, { paseo: null }))?.tools.length ?? 0;
  };
  assert.equal(await open([REMOTE, LOCAL], { workspaceId: "wks-1" }), 3);
  assert.equal(await open([{ ...LOCAL, id: "default" }], { workspaceId: "wks-1" }), 3);
  assert.equal(await open([REMOTE], { workspaceId: "wks-1" }), 0);
  assert.equal(await open([LOCAL], { workspaceId: "wks-1", background: true }), 0);
  assert.equal(await open([LOCAL], { workspaceId: null }), 0);
  // A Paseo without hooks: nothing registered.
  assert.equal(typeof registerAgentTools({}, { list: async () => [] }), "function");
});

const yes = { available: true, reason: null, hooks: true };
const no = { available: false, reason: "No workspaces API.", hooks: true };
const remote = { defaultLocal: false, anyLocal: false };
const saved = { defaultLocal: false, anyLocal: true };
const bare = { defaultLocal: true, anyLocal: true };

test("local host: each answer is kept apart, and a failed one is unknown whatever the other says", () => {
  assert.equal(localScope("checking", "checking"), "checking");
  assert.equal(localScope(yes, "checking"), "checking");
  assert.equal(localScope("checking", remote), "checking");
  // The connection list failing before or after support answers: unknown, never stuck checking.
  assert.equal(localScope("checking", "unknown"), "unknown");
  assert.equal(localScope(yes, "unknown"), "unknown");
  assert.equal(localScope("unknown", remote), "unknown");
  assert.equal(localScope(yes, bare), "default");
  assert.equal(localScope(yes, saved), "saved");
  assert.equal(localScope(yes, remote), "remote-only");
  assert.equal(localScope(no, remote), "unavailable");
  assert.equal(localScope(no, saved), "local-unavailable");
  assert.equal(localScope(no, bare), "local-unavailable");
  assert.equal(localScope({ ...yes, hooks: false }, saved), "no-hooks");
  assert.equal(localScope({ ...yes, hooks: false }, remote), "remote-only");
  // Connections passes the saved connections it has at hand, ahead of the list's answer.
  assert.equal(localScope(yes, remote, true), "saved");
  assert.equal(localScope(yes, saved, false), "remote-only");
  assert.equal(localScope(yes, bare, false), "default");
});

test("local host: Connections and Notifications say what this host does", () => {
  assert.match(localScopeText("remote-only"), /^Off\./);
  assert.match(localScopeText("no-hooks"), /^Off\..*no agent hooks/);
  assert.match(localScopeText("default"), /^On\./);
  assert.match(localScopeText("unavailable", "No workspaces API."), /No workspaces API\.$/);
  assert.match(localScopeText("unknown"), /Check again/);
  // Notifications: the routes show only where local agents can be pushed at all.
  for (const scope of ["default", "saved"] as const) assert.equal(localPushText(scope), null);
  for (const scope of ["checking", "unknown", "remote-only", "unavailable", "local-unavailable", "no-hooks"] as const) {
    assert.ok(localPushText(scope), scope);
    assert.equal(localWorks(scope), false);
  }
  assert.match(localPushText("remote-only")!, /^Nothing is pushed for local agents: this host has no Local \(Paseo\) connection\. Add it under Connections\./);
  assert.match(localPushText("no-hooks")!, /no agent hooks/);
  assert.match(localPushText("unknown")!, /Check again/);
});

// The event the server would push for a route: a routine finish ends without a question and leaves
// the ticket in review.
function viewFor(kind: LocalEventKind, status = "in_review") {
  const event: LocalEvent = { id: `e-${kind}`, kind, at: new Date().toISOString(), actorName: "Fake agent", actorKind: "agent", actorId: "a", preview: "", commentId: null, headline: "", detail: "", end: "Done." };
  return { event, read: false, place: "inbox" as const, card: { statusCategory: status } } as never;
}

const KINDS: Record<string, LocalEventKind[]> = { agent_waiting: ["agent_question", "permission_requested"], task_failed: ["agent_failed"], agent_comment: ["agent_finished"] };

test("routing: each route names the switch the server checks, and says pushed exactly when the server pushes", () => {
  for (const route of LOCAL_ROUTES) {
    assert.ok(PUSH_KINDS.some((kind) => kind.value === route.kind && kind.label === route.switchLabel));
    const kinds = KINDS[route.kind]!;
    for (const kind of kinds) assert.equal(pushKindOf(kind), route.kind);
    const cases: PushPrefs[] = [
      { enabled: true, onlyNeedsMe: true, kinds: DEFAULT_PUSH_KINDS },
      { enabled: true, onlyNeedsMe: false, kinds: DEFAULT_PUSH_KINDS },
      { enabled: false, onlyNeedsMe: false, kinds: ALL_PUSH_KINDS },
      { enabled: true, onlyNeedsMe: false, kinds: ALL_PUSH_KINDS.filter((kind) => kind !== route.kind) },
      { enabled: true, onlyNeedsMe: true, kinds: [route.kind] },
    ];
    for (const prefs of cases) {
      for (const kind of kinds) {
        const pushed = skipReason(viewFor(kind), prefs, new Set()) === null;
        assert.equal(routeState(prefs, route).startsWith("Pushed"), pushed, `${kind} ${JSON.stringify(prefs)}: ${routeState(prefs, route)}`);
      }
    }
  }
  // The exception the routine line names: a finish that leaves the ticket Blocked.
  assert.equal(skipReason(viewFor("agent_finished", "blocked"), { enabled: true, onlyNeedsMe: true, kinds: DEFAULT_PUSH_KINDS }, new Set()), null);
  assert.match(routeState({ enabled: true, onlyNeedsMe: true, kinds: DEFAULT_PUSH_KINDS }, LOCAL_ROUTES[2]!), /Blocked/);
});
