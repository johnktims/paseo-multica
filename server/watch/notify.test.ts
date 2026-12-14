import assert from "node:assert/strict";
import { test } from "node:test";
import { DEFAULT_CONNECTION } from "../connection.ts";
import { pushHook } from "./notify.ts";
import type { WatchSnapshot } from "./snapshot.ts";

const T0 = Date.parse("2026-12-07T12:00:00Z");

function snapshot(ids: string[], polledAt: number): WatchSnapshot {
  return {
    polledAt,
    notifications: ids.map((id, index) => ({
      id,
      issue_id: `issue-${id}`,
      issue_identifier: `OPS-${index + 1}`,
      type: "mentioned",
      created_at: new Date(polledAt - 1000).toISOString(),
      actor_type: "member",
      actor: "member:Sam Okafor",
      summary: "Can you look?",
      read: false,
      severity: "info",
    })),
  } as unknown as WatchSnapshot;
}

function fakeServer() {
  const sent: { title: string; key?: string; open?: unknown }[] = [];
  const server = {
    registerSettings: () => ({ read: async () => ({ status: "invalid", revision: "", error: "" }), subscribe: () => () => {} }),
    notifications: { send: async (message: { title: string }) => (sent.push(message), { status: "sent" as const, notificationId: "x" }) },
  } as unknown as Parameters<typeof pushHook>[0];
  return { server, sent };
}

const ops = { id: "ops-1a2b", label: "Operations", profile: "ops", workspaceId: null };
const issueGet = async (args: string[]) => ({ identifier: "OPS-1", title: `Ticket ${args[2]}` });

test("a push opens its own connection, and names it when the host has several", async () => {
  const { server, sent } = fakeServer();
  const hook = pushHook(server, issueGet);
  await hook(snapshot([], T0), snapshot(["n1"], T0 + 10_000), { connection: ops, connectionCount: 2 });
  assert.equal(sent.length, 1);
  assert.equal(sent[0]!.title, "Operations · OPS-1 · Sam Okafor mentioned you");
  assert.deepEqual(sent[0]!.open, { type: "screen", screenId: "issue", params: { issueId: "issue-n1", scope: "all", connection: "ops-1a2b", latest: "n1" } });
  // With one connection the title stays as it was, and the default connection is named in params.
  await hook(snapshot([], T0), snapshot(["n2"], T0 + 10_000), { connection: DEFAULT_CONNECTION, connectionCount: 1 });
  assert.equal(sent[1]!.title, "OPS-1 · Sam Okafor mentioned you");
  assert.deepEqual(sent[1]!.open, { type: "screen", screenId: "issue", params: { issueId: "issue-n2", scope: "all", connection: "default", latest: "n2" } });
});

test("a burst opens its newest ticket on the source connection", async () => {
  const { server, sent } = fakeServer();
  await pushHook(server, issueGet)(snapshot([], T0), snapshot(["a", "b", "c", "d"], T0 + 10_000), { connection: ops, connectionCount: 3 });
  assert.equal(sent.length, 1);
  assert.equal(sent[0]!.title, "Operations · 4 new items in your Multica inbox");
  assert.deepEqual(sent[0]!.open, { type: "screen", screenId: "issue", params: { issueId: "issue-d", scope: "all", connection: "ops-1a2b", latest: "d" } });
});

test("a rate limit on one connection holds back the others' pushes too", async () => {
  const sent: string[] = [];
  const server = {
    registerSettings: () => ({ read: async () => ({ status: "invalid", revision: "", error: "" }), subscribe: () => () => {} }),
    notifications: { send: async (message: { title: string }) => (sent.push(message.title), { status: "rate_limited" as const }) },
  } as unknown as Parameters<typeof pushHook>[0];
  const hook = pushHook(server, issueGet);
  await hook(snapshot([], T0), snapshot(["n1"], T0 + 10_000), { connection: ops, connectionCount: 2 });
  await hook(snapshot([], T0), snapshot(["n2"], T0 + 10_000), { connection: DEFAULT_CONNECTION, connectionCount: 2 });
  assert.equal(sent.length, 1);
});

test("an item is pushed once, whether a stream refresh or a poll sees it first (issue #134)", async () => {
  const { server, sent } = fakeServer();
  const hook = pushHook(server, issueGet);
  // The stream's refresh sees it, then a poll that compared against an older snapshot sees it again.
  await hook(snapshot([], T0), snapshot(["n1"], T0 + 1_000), { connection: ops, connectionCount: 1 });
  await hook(snapshot([], T0), snapshot(["n1"], T0 + 10_000), { connection: ops, connectionCount: 1 });
  assert.equal(sent.length, 1);
  // The same id on another connection is another item.
  await hook(snapshot([], T0), snapshot(["n1"], T0 + 10_000), { connection: DEFAULT_CONNECTION, connectionCount: 2 });
  assert.equal(sent.length, 2);
});
