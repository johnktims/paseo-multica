// The local (Paseo) connection end to end on the server: the plugin's real entry registers its
// handlers on a stand-in server, and each ticket RPC is called for the "paseo" connection with a
// stubbed Paseo SDK (paseo-fixtures.ts). Every answer must pass the RPC's own output schema, the
// same check Paseo makes before the client sees it. The multica CLI and config are pointed at paths
// that don't exist, so nothing here can reach a real Multica.
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, beforeEach, test } from "node:test";
import type { ZodType } from "zod";
import { NotSupportedError } from "./backend.ts";
import { stubPaseo, type StubPaseo } from "./paseo-fixtures.ts";

const dir = mkdtempSync(join(tmpdir(), "paseo-backend-test-"));
process.env.PASEO_MULTICA_BIN = join(dir, "no-multica");
process.env.PASEO_MULTICA_CONFIG = join(dir, "no-config.json");

type Handler = (input: unknown, context: unknown) => Promise<unknown>;
const handlers = new Map<string, { output?: ZodType; handler: Handler }>();
let cleanup: () => void;
let contracts: typeof import("../shared/contracts.ts");
let backend: typeof import("./paseo-backend.ts");
const LOCAL = { id: "paseo", label: "Local", profile: null, workspaceId: null, type: "paseo" as const };

before(async () => {
  contracts = await import("../shared/contracts.ts");
  backend = await import("./paseo-backend.ts");
  const { contribute } = await import("./plugin.ts");
  const settings = (values: unknown) => ({ read: async () => ({ status: "ready", revision: "1", values }), subscribe: () => () => {} });
  const server = {
    registerSettings: (definition: { id: string }) => settings(definition.id === "connections" ? { connections: [LOCAL] } : definition.id === "commands" ? { allow: true } : { enabled: false, kinds: [] }),
    handle: (contract: { name: string; output?: ZodType }, handler: Handler) => void handlers.set(contract.name, { output: contract.output, handler }),
    notifications: { send: async () => {} },
  };
  const silent = console.error;
  console.error = () => {};
  cleanup = contribute(server as never) as () => void;
  console.error = silent;
});

after(() => {
  cleanup?.();
  rmSync(dir, { recursive: true, force: true });
});

beforeEach(() => backend.resetPaseoBackend());

async function call(name: string, input: Record<string, unknown>, paseo: unknown) {
  const entry = handlers.get(name);
  assert.ok(entry, `no handler for ${name}`);
  const output = await entry.handler({ connection: "paseo", ...input }, { paseo });
  const parsed = entry.output!.safeParse(output);
  assert.ok(parsed.success, `${name}: ${parsed.success ? "" : parsed.error.message}`);
  return output as any;
}

test("support: offered when the SDK has the calls and lists workspaces", async () => {
  assert.deepEqual(await call("multica.local.support", {}, stubPaseo()), { available: true, reason: null });
  const old = await call("multica.local.support", {}, { workspaces: { list: async () => ({ entries: [] }) } });
  assert.equal(old.available, false);
  assert.match(old.reason, /update Paseo/);
  const failing = stubPaseo();
  failing.workspaces.list = async () => {
    throw new Error("not allowed");
  };
  assert.match((await call("multica.local.support", {}, failing)).reason, /not allowed/);
  await assert.rejects(handlers.get("multica.issues")!.handler({ connection: "paseo", projectIds: null }, {}), /update Paseo/);
});

test("board: every workspace is a ticket, with keys saved once in its metadata", async () => {
  const paseo = stubPaseo();
  const issues = await call("multica.issues", { projectIds: null }, paseo);
  assert.deepEqual(issues.map((issue: any) => [issue.identifier, issue.statusCategory]), [
    ["LW-1", "in_review"],
    ["LW-2", "in_progress"],
    ["LW-3", "todo"],
    ["SA-1", "backlog"],
  ]);
  assert.deepEqual(paseo.metadataWrites.map((write) => (write.patch["multica.ticket"] as { key: string }).key), ["LW-2", "LW-3", "SA-1"]);
  // Other fields under the key survive the write.
  assert.equal((paseo.metadataWrites[2]!.patch["multica.ticket"] as { status: string }).status, "backlog");
  await call("multica.issues", { projectIds: null }, paseo);
  assert.equal(paseo.metadataWrites.length, 3);
  const one = await call("multica.issues", { projectIds: [issues[3].projectId] }, paseo);
  assert.deepEqual(one.map((issue: any) => issue.identifier), ["SA-1"]);
  // The board needs no timelines.
  assert.deepEqual(paseo.timelineReads, []);
});

test("boards loading together while keys are being saved hand out each key once", async () => {
  // Paseo lists newest first, so keys are saved in a different order than they're numbered.
  const paseo = stubPaseo({ metadataDelayMs: 5, newestFirst: true });
  const loads = await Promise.all([0, 1, 2, 3].map(async (i) => {
    await new Promise((done) => setTimeout(done, i * 4));
    return call("multica.issues", { projectIds: null }, paseo);
  }));
  for (const issues of loads) assert.deepEqual(issues.map((issue: any) => issue.identifier).sort(), ["LW-1", "LW-2", "LW-3", "SA-1"]);
  assert.equal(paseo.metadataWrites.length, 3);
  const byTitle = new Map(loads[0]!.map((issue: any) => [issue.title, issue.identifier]));
  assert.equal(byTitle.get("Dark mode for settings"), "LW-2");
});

test("a host that can't store metadata keeps the keys it gave for as long as the plugin runs", async () => {
  const paseo = stubPaseo({ metadataFails: true });
  const first = await call("multica.issues", { projectIds: null }, paseo);
  const second = await call("multica.issues", { projectIds: null }, paseo);
  assert.deepEqual(first.map((issue: any) => issue.identifier), second.map((issue: any) => issue.identifier));
});

test("ticket: by key or id, with runs, the agents to talk to, and its details", async () => {
  const paseo = stubPaseo();
  const byKey = await call("multica.issue", { id: "LW-1" }, paseo);
  const byId = await call("multica.issue", { id: byKey.id }, paseo);
  assert.equal(byId.identifier, "LW-1");
  assert.equal(byKey.description, "Checkout gives up after 5 s.");
  assert.equal(byKey.priority, "high");
  assert.deepEqual(byKey.runs.map((run: any) => run.summary), ["Comment by You", "Initial run"]);
  assert.deepEqual(byKey.agents, [{ id: "fake-agent", name: "Fake agent" }]);
  assert.deepEqual(byKey.details.properties, [{ name: "Branch", value: "retry-timeouts-on-checkout" }]);
  await assert.rejects(call("multica.issue", { id: "LW-99" }, paseo), /No workspace/);
});

test("ticket page: threads, activity, runs, transcript and work directory", async () => {
  const paseo = stubPaseo();
  const comments = await call("multica.comments", { issueId: "LW-1" }, paseo);
  assert.equal(comments.threads.length, 1);
  assert.equal(comments.threads[0].replies.length, 3);
  assert.deepEqual(comments.workingAgents, []);
  assert.deepEqual((await call("multica.comments", { issueId: "LW-2" }, paseo)).workingAgents, ["Fake agent"]);
  const activity = await call("multica.ticket.activity", { issueId: "LW-1" }, paseo);
  assert.equal(activity.events[0].action, "created");
  assert.deepEqual(activity.runs.map((run: any) => run.status), ["completed", "completed"]);
  const transcript = await call("multica.run.transcript", { issueId: "LW-1", runId: activity.runs[0].id }, paseo);
  assert.equal(transcript[0].text, "npm test -- checkout");
  await assert.rejects(call("multica.run.transcript", { issueId: "LW-1", runId: "nope-t1" }, paseo), /No run/);
  const live = await call("multica.ticket.activity", { issueId: "LW-2" }, paseo);
  assert.equal(live.runs[0].latestStep, "npm run storybook");
  // The fixture's directories don't exist here: no path, with the reason.
  const workdir = await call("multica.ticket.workdir", { issueId: "LW-1" }, paseo);
  assert.equal(workdir.path, null);
  assert.match(workdir.reason, /workspace's directory/);
  assert.equal(workdir.commands, true);
});

test("navigation: projects, pins, labels, statuses, agents, search, an empty inbox", async () => {
  const paseo = stubPaseo();
  const tree = await call("multica.tree", {}, paseo);
  assert.deepEqual(tree.unfiled.map((project: any) => [project.title, project.issueCount]).sort(), [["lumen-web", 3], ["status-api", 1]]);
  const pins = await call("multica.pins", {}, paseo);
  assert.deepEqual(pins.issues.map((issue: any) => issue.identifier), ["SA-1"]);
  assert.deepEqual((await call("multica.labels", {}, paseo)).map((label: any) => label.name), ["bug", "design", "feature", "tech debt"]);
  assert.equal((await call("multica.statuses", { projectId: null }, paseo)).length, 7);
  assert.deepEqual(await call("multica.agents.usable", {}, paseo), [{ id: "fake-agent", name: "Fake agent" }]);
  assert.deepEqual(await call("multica.whoami", {}, paseo), { userId: "local", agentIds: ["fake-agent"] });
  const agents = await call("multica.agents", {}, paseo);
  assert.equal(agents[0].working, true);
  assert.equal(agents[0].activeRuns[0].issueIdentifier, "LW-2");
  assert.equal(agents[0].lastRun.issueIdentifier, "LW-1");
  const hits = await call("multica.search", { query: "429" }, paseo);
  assert.deepEqual(hits.map((hit: any) => [hit.identifier, hit.matchSource]), [["LW-1", "comment"]]);
  assert.deepEqual((await call("multica.search", { query: "export", includeClosed: false }, paseo)).map((hit: any) => hit.identifier), ["SA-1"]);
  assert.deepEqual(await call("multica.inbox.list", { filter: "inbox" }, paseo), []);
  assert.deepEqual(await call("multica.inbox.count", {}, paseo), { unread: 0 });
  assert.deepEqual(await call("multica.ticket.prs", { issueId: "LW-1" }, paseo), []);
  assert.deepEqual((await call("multica.pr.list", {}, paseo)).rows, []);
  assert.equal((await call("multica.workdirs", {}, paseo)).length, 0);
});

test("writes say they aren't available yet, and never touch the multica CLI", async () => {
  const paseo = stubPaseo();
  const writes: [string, Record<string, unknown>][] = [
    ["multica.comment.add", { issueId: "LW-1", content: "hi", parentId: null }],
    ["multica.issue.status", { issueId: "LW-1", status: "done" }],
    ["multica.issue.assign", { issueId: "LW-1", agentId: "fake-agent" }],
    ["multica.issue.update", { issueId: "LW-1", change: { kind: "priority", value: "low" } }],
    ["multica.issue.create", { title: "New", description: "", projectId: null }],
    ["multica.run.cancel", { issueId: "LW-1", runId: "x-t1" }],
    ["multica.inbox.action", { issueId: "LW-1", notificationId: "n1", action: "read", until: null }],
  ];
  for (const [name, input] of writes) {
    await assert.rejects(handlers.get(name)!.handler({ connection: "paseo", ...input }, { paseo }), (error: Error) => error instanceof NotSupportedError && error.message === "Not available on a local connection yet", name);
  }
});

test("a local connection never runs the CLI, even by mistake", async () => {
  const { withConnection } = await import("./connection.ts");
  const { runMultica } = await import("./cli.ts");
  await assert.rejects(withConnection(LOCAL, async () => runMultica(["issue", "list"])), /doesn't use the multica CLI/);
  assert.equal(contracts.isLocalConnection(LOCAL), true);
});

test("live: a subscriber to the local connection hears which tickets changed", async () => {
  const { localFingerprints, changedTopics } = await import("./watch/local-live.ts");
  const paseo: StubPaseo = stubPaseo();
  const before = await localFingerprints(paseo);
  await paseo.workspaces.ref("wks_aaaa000000000003").setMetadata({ "multica.ticket": { status: "done" } });
  const topics = changedTopics(before, await localFingerprints(paseo));
  assert.deepEqual(topics, ["issues", "runs", "issue:wks-aaaa000000000003"]);
  assert.deepEqual(changedTopics(before, before), []);
});
