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
// Drafts, archived tickets and pins go here, never into a real Paseo home.
process.env.PASEO_MULTICA_DATA = join(dir, "data");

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

beforeEach(async () => {
  backend.resetPaseoBackend();
  rmSync(join(dir, "data"), { recursive: true, force: true });
  (await import("./local-store.ts")).resetStoreCache();
});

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

// Writes (issue #89). The stub keeps what each write did (sends, created workspaces and agents,
// archives, stops) so the tests can check what Paseo was asked to do.
const LUMEN = "prj-0a1b2c3d4e5f6071";
const RUNNING_AGENT = "22222222-2222-4222-8222-222222222222";

async function draft(paseo: StubPaseo, fields: Record<string, unknown> = {}) {
  return call("multica.issue.create", { title: "Speed up the product page", description: "Render the first screen on the server.", projectId: LUMEN, status: "todo", assigneeId: null, priority: "high", ...fields }, paseo);
}

async function threadTexts(paseo: StubPaseo, issueId: string): Promise<string[]> {
  const { threads } = await call("multica.comments", { issueId }, paseo);
  return threads.flatMap((thread: { root: { content: string }; replies: { content: string }[] }) => [thread.root.content, ...thread.replies.map((reply) => reply.content)]);
}

test("create: without an agent a ticket is a draft in the plugin's data, with a key of its own", async () => {
  const paseo = stubPaseo();
  const created = await draft(paseo);
  assert.match(created.identifier, /^LW-\d+$/);
  assert.equal(paseo.created.workspaces.length, 0);
  const board = await call("multica.issues", { projectIds: null }, paseo);
  const card = board.find((item: { identifier: string }) => item.identifier === created.identifier);
  assert.equal(card.statusKey, "todo");
  assert.equal(card.priority, "high");
  const page = await call("multica.issue", { id: created.identifier }, paseo);
  assert.match(page.details.properties.find((item: { name: string }) => item.name === "Workspace").value, /None yet/);
  assert.equal((await call("multica.ticket.activity", { issueId: created.identifier }, paseo)).events[0].text, "created the ticket");
  const { readStore } = await import("./local-store.ts");
  assert.equal((await readStore()).drafts[0]!.key, created.identifier);
  // A comment on a draft is a note on it.
  await call("multica.comment.add", { issueId: created.identifier, content: "Check the hero image first.", parentId: null, clientId: "note-client-1" }, paseo);
  assert.deepEqual(await threadTexts(paseo, created.identifier), ["Check the hero image first."]);
  assert.equal(paseo.sends.length, 0);
  // A project is required: the ticket's workspace goes in it.
  await assert.rejects(draft(paseo, { projectId: null }));
});

test("assigning a draft starts a worktree workspace and an agent, and the ticket keeps its key", async () => {
  const paseo = stubPaseo();
  const created = await draft(paseo);
  await call("multica.comment.add", { issueId: created.identifier, content: "A note before it starts.", parentId: null, clientId: "note-client-2" }, paseo);
  assert.deepEqual(await call("multica.issue.assign", { issueId: created.identifier, agentId: "fake-agent" }, paseo), { assigneeName: "Fake agent" });
  const [made] = paseo.created.workspaces;
  assert.ok(made);
  const source = (made.options as { source: Record<string, unknown> }).source;
  assert.equal(source.kind, "worktree");
  assert.equal(source.projectId, "prj_0a1b2c3d4e5f6071");
  assert.equal(source.branchName, backend.branchFor(created.identifier, "Speed up the product page"));
  const [agent] = paseo.created.agents;
  assert.equal(agent!.workspaceId, made.id);
  assert.equal(agent!.options.prompt, "Speed up the product page\n\nRender the first screen on the server.");
  const page = await call("multica.issue", { id: created.identifier }, paseo);
  assert.equal(page.identifier, created.identifier);
  assert.equal(page.assigneeName, "Fake agent");
  assert.equal(page.priority, "high");
  const { readStore } = await import("./local-store.ts");
  assert.equal((await readStore()).drafts.length, 0);
  const texts = await threadTexts(paseo, created.identifier);
  assert.ok(texts.includes("A note before it starts."), "the draft's notes move with it");
  assert.ok(texts.some((text) => text.startsWith("Speed up the product page")), "the prompt is the first comment");
});

test("create with an agent starts it at once; Backlog with an agent waits as a draft", async () => {
  const paseo = stubPaseo();
  const started = await draft(paseo, { assigneeId: "fake-agent" });
  assert.equal(paseo.created.agents.length, 1);
  const waiting = await draft(paseo, { assigneeId: "fake-agent", status: "backlog", title: "Later" });
  assert.equal(paseo.created.agents.length, 1);
  assert.notEqual(started.identifier, waiting.identifier);
  await call("multica.issue.status", { issueId: waiting.identifier, status: "todo" }, paseo);
  assert.equal(paseo.created.agents.length, 2, "leaving Backlog starts its agent");
});

test("comments while a turn runs queue in order, once each, and never interrupt it", async () => {
  const paseo = stubPaseo();
  const texts = [1, 2, 3].map((n) => `Also check the image sizes (${n} of 3)`);
  for (const [n, content] of texts.entries()) await call("multica.comment.add", { issueId: "LW-2", content, parentId: null, clientId: `client-queue-${n}` }, paseo);
  assert.deepEqual(
    paseo.sends.map((send) => [send.delivered, send.activeTurnBehavior, send.messageId]),
    texts.map((_, n) => ["queued", "queue", `paseo-client-queue-${n}`]),
  );
  const activity = await call("multica.ticket.activity", { issueId: "LW-2" }, paseo);
  assert.equal(activity.runs.filter((run: { status: string }) => run.status === "queued").length, 3);
  assert.equal(activity.runs.filter((run: { status: string }) => run.status === "running").length, 1);
  // A retry of something already queued is the same comment.
  const again = await call("multica.comment.add", { issueId: "LW-2", content: texts[0], parentId: null, clientId: "client-queue-0", retry: true }, paseo);
  assert.equal(again.replayed, true);
  assert.equal(paseo.queueOf(RUNNING_AGENT).items.length, 3);
  const queuedTexts = (await threadTexts(paseo, "LW-2")).filter((text) => text.startsWith("Also check"));
  assert.deepEqual(queuedTexts, texts);
  // The turn ends; the three go together as the next turn, still once each and in order.
  paseo.finishTurn(RUNNING_AGENT);
  backend.resetPaseoBackend();
  const delivered = (await threadTexts(paseo, "LW-2")).filter((text) => text.startsWith("Also check"));
  assert.deepEqual(delivered, texts);
  const replay = await call("multica.comment.add", { issueId: "LW-2", content: texts[2], parentId: null, clientId: "client-queue-2", retry: true }, paseo);
  assert.equal(replay.replayed, true);
  assert.equal(paseo.sends.filter((send) => send.delivered === "turn" || send.delivered === "interrupted").length, 0);
});

test("without a send queue, a comment waits for the running turn instead of interrupting it", async () => {
  const paseo = stubPaseo({ noQueue: true });
  await assert.rejects(handlers.get("multica.comment.add")!.handler({ connection: "paseo", issueId: "LW-2", content: "Later, please", parentId: null, clientId: "client-wait-1" }, { paseo }), /^Error: Waiting: /);
  assert.equal(paseo.sends.length, 0);
  paseo.finishTurn(RUNNING_AGENT);
  await call("multica.comment.add", { issueId: "LW-2", content: "Later, please", parentId: null, clientId: "client-wait-1", retry: true }, paseo);
  assert.deepEqual(
    paseo.sends.map((send) => [send.delivered, send.activeTurnBehavior, send.messageId]),
    [["turn", undefined, "paseo-client-wait-1"]],
  );
});

test("stop: the running turn ends as stopped, and the comments queued behind it go on", async () => {
  const paseo = stubPaseo({ sdkStop: true });
  await call("multica.comment.add", { issueId: "LW-2", content: "Then this", parentId: null, clientId: "client-stop-1" }, paseo);
  const before = await call("multica.ticket.activity", { issueId: "LW-2" }, paseo);
  assert.deepEqual(before.stop, { available: true, reason: null });
  const running = before.runs.find((run: { status: string }) => run.status === "running");
  await call("multica.run.cancel", { issueId: "LW-2", runId: running.id }, paseo);
  assert.deepEqual(paseo.stops, [RUNNING_AGENT]);
  const after = await call("multica.ticket.activity", { issueId: "LW-2" }, paseo);
  assert.equal(after.runs.find((run: { id: string }) => run.id === running.id).status, "cancelled");
  assert.equal(paseo.queueOf(RUNNING_AGENT).items.length, 0, "the held queue was released");
  assert.ok(after.runs.some((run: { status: string }) => run.status === "running"));
});

test("a queued comment's run can be taken back before it reaches the agent", async () => {
  const paseo = stubPaseo();
  await call("multica.comment.add", { issueId: "LW-2", content: "Never mind this", parentId: null, clientId: "client-withdraw-1" }, paseo);
  const queued = (await call("multica.ticket.activity", { issueId: "LW-2" }, paseo)).runs.find((run: { status: string }) => run.status === "queued");
  await call("multica.run.cancel", { issueId: "LW-2", runId: queued.id }, paseo);
  assert.equal(paseo.queueOf(RUNNING_AGENT).items.length, 0);
});

test("edits: title, description, priority, labels, status by hand and back to automatic", async () => {
  const paseo = stubPaseo();
  const update = (change: Record<string, unknown>) => call("multica.issue.update", { issueId: "LW-3", change }, paseo);
  await update({ kind: "title", value: "Upgrade the router to v7" });
  await update({ kind: "description", value: "Breaking changes in loaders." });
  await update({ kind: "priority", value: "urgent" });
  await update({ kind: "addLabel", labelId: "label-bug" });
  await update({ kind: "removeLabel", labelId: "label-tech-debt" });
  let page = await call("multica.issue", { id: "LW-3" }, paseo);
  assert.equal(page.title, "Upgrade the router to v7");
  assert.equal(page.description, "Breaking changes in loaders.");
  assert.equal(page.priority, "urgent");
  assert.deepEqual(page.details.labels.map((label: { name: string }) => label.name), ["bug"]);
  const derived = page.statusKey;
  await call("multica.issue.status", { issueId: "LW-3", status: "blocked" }, paseo);
  assert.equal((await call("multica.issue", { id: "LW-3" }, paseo)).statusKey, "blocked");
  await call("multica.issue.status", { issueId: "LW-3", status: "auto" }, paseo);
  page = await call("multica.issue", { id: "LW-3" }, paseo);
  assert.equal(page.statusKey, derived);
  await assert.rejects(update({ kind: "project", projectId: "prj-1b2c3d4e5f607182" }), (error: Error) => error instanceof NotSupportedError);
  // A draft's edits stay in the drafts file.
  const created = await draft(paseo);
  await call("multica.issue.update", { issueId: created.identifier, change: { kind: "title", value: "Speed up the cart page" } }, paseo);
  assert.equal((await call("multica.issue", { id: created.identifier }, paseo)).title, "Speed up the cart page");
});

test("reassigning starts a new agent in the same workspace, a thread of its own", async () => {
  const paseo = stubPaseo();
  await call("multica.issue.assign", { issueId: "LW-1", agentId: "fake-agent" }, paseo);
  assert.equal(paseo.created.agents[0]!.workspaceId, "wks_aaaa000000000001");
  assert.equal(paseo.created.workspaces.length, 0);
  const { threads } = await call("multica.comments", { issueId: "LW-1" }, paseo);
  assert.ok(threads.length >= 2);
  // Unassigned, a comment is a note and reaches no agent.
  await call("multica.issue.assign", { issueId: "LW-1", agentId: null }, paseo);
  await call("multica.comment.add", { issueId: "LW-1", content: "Just a note.", parentId: null, clientId: "client-unassigned" }, paseo);
  assert.equal(paseo.sends.length, 0);
  assert.ok((await threadTexts(paseo, "LW-1")).includes("Just a note."));
});

test("archive: the workspace goes, the ticket stays as Done on the board and in search", async () => {
  const paseo = stubPaseo();
  await call("multica.issue.archive", { issueId: "LW-3" }, paseo);
  assert.deepEqual(paseo.archived, ["wks_aaaa000000000003"]);
  backend.resetPaseoBackend();
  const card = (await call("multica.issues", { projectIds: null }, paseo)).find((item: { identifier: string }) => item.identifier === "LW-3");
  assert.equal(card.statusKey, "done");
  const hits = await call("multica.search", { query: "router", includeClosed: true }, paseo);
  assert.ok(hits.some((hit: { identifier: string }) => hit.identifier === "LW-3"));
  assert.deepEqual(await call("multica.issue.archive", { issueId: "LW-3" }, paseo), { ok: true });
  await assert.rejects(call("multica.issue.update", { issueId: "LW-3", change: { kind: "priority", value: "low" } }, paseo), new RegExp(backend.ARCHIVED_TICKET.slice(0, 20)));
  // If Paseo refuses, the ticket isn't remembered as archived.
  const refusing = stubPaseo({ archiveError: "busy" });
  await assert.rejects(call("multica.issue.archive", { issueId: "LW-1" }, refusing), /didn't archive/);
  const { readStore } = await import("./local-store.ts");
  assert.ok(!(await readStore()).archived.some((ticket) => ticket.workspaceId === "wks_aaaa000000000001"));
});

test("a Paseo without the write calls says so, and never touches the multica CLI", async () => {
  const paseo = stubPaseo({ readOnly: true });
  await assert.rejects(draft(paseo), /doesn't let plugins create workspaces/);
  await assert.rejects(call("multica.issue.assign", { issueId: "LW-1", agentId: "fake-agent" }, paseo), /create workspaces/);
  await assert.rejects(handlers.get("multica.inbox.action")!.handler({ connection: "paseo", issueId: "LW-1", notificationId: "n1", action: "read", until: null }, { paseo }), (error: Error) => error instanceof NotSupportedError);
});

test("agent tools: set the status, add a note, create a draft in the same project", async () => {
  const { localTools } = await import("./agent-tools.ts");
  const paseo = stubPaseo();
  const tools = localTools(paseo, LOCAL, { id: RUNNING_AGENT, workspaceId: "wks_aaaa000000000002", provider: "fake-agent" });
  const tool = (name: string) => tools.find((item) => item.name === name)!;
  const context = {} as never;
  assert.deepEqual(await tool("multica_set_status").execute({ status: "in_review" }, context), { text: "Set the ticket to In Review." });
  assert.equal((await call("multica.issue", { id: "LW-2" }, paseo)).statusKey, "in_review");
  assert.equal((await tool("multica_set_status").execute({ status: "auto" }, context) as { text: string }).text, "The ticket's status follows your activity again.");
  await tool("multica_add_note").execute({ text: "The theme tokens cover every screen." }, context);
  const { threads } = await call("multica.comments", { issueId: "LW-2" }, paseo);
  const note = threads.find((thread: { root: { content: string } }) => thread.root.content === "The theme tokens cover every screen.");
  assert.equal(note.root.authorName, "Fake agent");
  const made = (await tool("multica_create_ticket").execute({ title: "Dark mode for the docs" }, context)) as { text: string };
  const key = made.text.match(/LW-\d+/)![0];
  const page = await call("multica.issue", { id: key }, paseo);
  assert.equal(page.statusKey, "todo");
  assert.equal(page.assigneeName, null);
  assert.equal(paseo.created.workspaces.length, 0);
  assert.equal(((await tool("multica_set_status").execute({ status: "nope" }, context)) as { isError?: boolean }).isError, true);
});
