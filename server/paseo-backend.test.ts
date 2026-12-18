// The local (Paseo) connection end to end on the server: the plugin's real entry registers its
// handlers on a stand-in server, and each ticket RPC is called for the "paseo" connection with a
// stubbed Paseo SDK (paseo-fixtures.ts). Every answer must pass the RPC's own output schema, the
// same check Paseo makes before the client sees it. The multica CLI and config are pointed at paths
// that don't exist, so nothing here can reach a real Multica.
import assert from "node:assert/strict";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, beforeEach, test } from "node:test";
import type { ZodType } from "zod";
import { NotSupportedError } from "./backend.ts";
import { AGENTS, stubPaseo, type StubPaseo } from "./paseo-fixtures.ts";
import type { TimelineEntry } from "./paseo-api.ts";

const dir = mkdtempSync(join(tmpdir(), "paseo-backend-test-"));
process.env.PASEO_MULTICA_BIN = join(dir, "no-multica");
process.env.PASEO_MULTICA_CONFIG = join(dir, "no-config.json");
// Drafts, archived tickets and pins go here, never into a real Paseo home.
process.env.PASEO_MULTICA_DATA = join(dir, "data");
// Pull requests come from the harness's fake gh (scripts/fake-gh), never GitHub.
process.env.PASEO_GH_BIN = join(import.meta.dirname, "../scripts/fake-gh/gh");
process.env.FAKE_GH_STATE = join(dir, "gh-state.json");
process.env.FAKE_GH_LOG = join(dir, "gh-calls.log");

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
  // This stub host has no addHook: no agent tools or local pushes, and the settings say so.
  assert.deepEqual(await call("multica.local.support", {}, stubPaseo()), { available: true, reason: null, hooks: false });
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

test("the board as changes since the client's copy: everything, then nothing, then the one that changed (issue #150)", async () => {
  const paseo = stubPaseo();
  const { applyDelta } = await import("../shared/issues-delta.ts");
  const first = await call("multica.issues.since", { projectIds: null, since: null }, paseo);
  assert.equal(first.full, true);
  assert.deepEqual(first.rows.map((issue: any) => issue.identifier), ["LW-1", "LW-2", "LW-3", "SA-1"]);
  const same = await call("multica.issues.since", { projectIds: null, since: first.version }, paseo);
  assert.equal(same.full, false);
  assert.deepEqual([same.rows, same.removed, same.version], [[], [], first.version]);
  await call("multica.issue.update", { issueId: "LW-3", change: { kind: "title", value: "Upgrade the router to v7" } }, paseo);
  const changed = await call("multica.issues.since", { projectIds: null, since: first.version }, paseo);
  assert.deepEqual(changed.rows.map((issue: any) => [issue.identifier, issue.title]), [["LW-3", "Upgrade the router to v7"]]);
  const patched = applyDelta(first.rows, changed);
  assert.deepEqual(patched, await call("multica.issues", { projectIds: null }, paseo));
  // A version the server never gave (another process, a restart): the whole list.
  assert.equal((await call("multica.issues.since", { projectIds: null, since: "gone.1" }, paseo)).full, true);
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
  // Each model of each available provider, grouped under the provider, its default model first.
  assert.deepEqual(byKey.agents, [{ id: "fake-agent/echo-1", name: "Echo 1", group: "Fake agent" }, { id: "fake-agent/echo-mini", name: "Echo mini", group: "Fake agent" }]);
  assert.equal(byKey.assigneeId, "fake-agent/echo-1");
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

test("navigation: projects, pins, labels, statuses, agents, search, the inbox", async () => {
  const paseo = stubPaseo();
  const tree = await call("multica.tree", {}, paseo);
  assert.deepEqual(tree.unfiled.map((project: any) => [project.title, project.issueCount]).sort(), [["lumen-web", 3], ["status-api", 1]]);
  const pins = await call("multica.pins", {}, paseo);
  assert.deepEqual(pins.issues.map((issue: any) => issue.identifier), ["SA-1"]);
  assert.deepEqual((await call("multica.labels", {}, paseo)).map((label: any) => label.name), ["bug", "design", "feature", "tech debt"]);
  assert.equal((await call("multica.statuses", { projectId: null }, paseo)).length, 7);
  assert.deepEqual(await call("multica.agents.usable", {}, paseo), [{ id: "fake-agent/echo-1", name: "Echo 1", group: "Fake agent" }, { id: "fake-agent/echo-mini", name: "Echo mini", group: "Fake agent" }]);
  assert.deepEqual(await call("multica.whoami", {}, paseo), { userId: "local", agentIds: ["fake-agent", "fake-agent/echo-1", "fake-agent/echo-mini"] });
  const agents = await call("multica.agents", {}, paseo);
  assert.equal(agents[0].working, true);
  assert.equal(agents[0].activeRuns[0].issueIdentifier, "LW-2");
  assert.equal(agents[0].lastRun.issueIdentifier, "LW-1");
  const hits = await call("multica.search", { query: "429" }, paseo);
  assert.deepEqual(hits.map((hit: any) => [hit.identifier, hit.matchSource]), [["LW-1", "comment"]]);
  assert.deepEqual((await call("multica.search", { query: "export", includeClosed: false }, paseo)).map((hit: any) => hit.identifier), ["SA-1"]);
  // Links in text (issue #126): no web app, the keys' prefixes; a key is found by searching for it.
  assert.deepEqual(await call("multica.links.scope", {}, paseo), { appUrl: null, workspaceSlug: null, prefixes: ["LW", "SA"] });
  assert.deepEqual((await call("multica.search", { query: "LW-2", includeClosed: true, limit: 5 }, paseo)).map((hit: any) => hit.identifier), ["LW-2"]);
  // LW-1's agent finished a turn; LW-2's is still on its first.
  assert.deepEqual((await call("multica.inbox.list", { filter: "inbox" }, paseo)).map((row: any) => row.identifier), ["LW-1"]);
  assert.deepEqual(await call("multica.inbox.count", {}, paseo), { unread: 1 });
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
  assert.deepEqual(topics, ["issues", "runs", "inbox", "issue:wks-aaaa000000000003"]);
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

// Issue #188: a queued comment's up arrow, Edit and Cancel on a local connection.
const steering = () => stubPaseo({ agents: AGENTS.map((item) => (item.id === RUNNING_AGENT ? { ...item, capabilities: { supportsActiveTurnSteering: true } } : item)) });
async function queuedOn(paseo: StubPaseo, content: string, clientId: string) {
  await call("multica.comment.add", { issueId: "LW-2", content, parentId: null, clientId }, paseo);
  const activity = await call("multica.ticket.activity", { issueId: "LW-2" }, paseo);
  const run = activity.runs.find((item: { status: string }) => item.status === "queued");
  const { threads } = await call("multica.comments", { issueId: "LW-2" }, paseo);
  const comments = threads.flatMap((thread: { root: unknown; replies: unknown[] }) => [thread.root, ...thread.replies]);
  const comment = comments.find((item: { id: string }) => item.id === run.triggerCommentId);
  return { activity, run, comment };
}
const queuedAction = (paseo: StubPaseo, commentId: string, runId: string, action: "steer" | "withdraw") => call("multica.comment.queued", { issueId: "LW-2", commentId, runId, action }, paseo);

test("queued comment: the up arrow shows only when the running agent takes added messages, and steers it in", async () => {
  const plain = stubPaseo();
  const before = await queuedOn(plain, "Also check the footer", "client-steer-0");
  assert.equal(before.comment.mine, true);
  const ahead = before.activity.runs.find((item: { status: string }) => item.status === "running");
  assert.notEqual(ahead.canSupplement, true, "no steering capability, no arrow");
  assert.equal((await queuedAction(plain, before.comment.id, before.run.id, "steer")).outcome, "unsupported");
  assert.equal(plain.queueOf(RUNNING_AGENT).items.length, 1, "it stays queued");
  assert.deepEqual(plain.promotes, []);

  const paseo = steering();
  const { activity, run, comment } = await queuedOn(paseo, "Also check the footer", "client-steer-1");
  assert.equal(activity.runs.find((item: { status: string }) => item.status === "running").canSupplement, true);
  const answer = await queuedAction(paseo, comment.id, run.id, "steer");
  assert.equal(answer.outcome, "steered");
  assert.deepEqual(paseo.promotes.map((item) => [item.agentId, item.mode]), [[RUNNING_AGENT, "steer"]]);
  assert.equal(paseo.queueOf(RUNNING_AGENT).items.length, 0);
  // A second tap finds nothing waiting and changes nothing.
  assert.equal((await queuedAction(paseo, comment.id, run.id, "steer")).outcome, "started");
  assert.equal(paseo.promotes.length, 1);
  const after = await call("multica.ticket.activity", { issueId: "LW-2" }, paseo);
  assert.ok(!after.runs.some((item: { status: string }) => item.status === "queued"));
  assert.equal((await threadTexts(paseo, "LW-2")).filter((text) => text === "Also check the footer").length, 1, "delivered once");
});

test("queued comment: when the turn ended first, nothing is steered", async () => {
  const paseo = steering();
  const { run, comment } = await queuedOn(paseo, "One more thing", "client-steer-2");
  paseo.agent(RUNNING_AGENT).status = "idle";
  assert.equal((await queuedAction(paseo, comment.id, run.id, "steer")).outcome, "ended");
  assert.deepEqual(paseo.promotes, []);
});

test("queued comment: Cancel and Edit take it back with its text; once taken, it is gone", async () => {
  const paseo = steering();
  const { run, comment } = await queuedOn(paseo, "Never mind this", "client-take-1");
  const answer = await queuedAction(paseo, comment.id, run.id, "withdraw");
  assert.equal(answer.outcome, "withdrawn");
  assert.equal(answer.content, "Never mind this");
  assert.equal(answer.commentId, null);
  assert.ok(answer.parentId, "the reply box of the agent's thread");
  assert.equal(paseo.queueOf(RUNNING_AGENT).items.length, 0);
  assert.equal((await queuedAction(paseo, comment.id, run.id, "withdraw")).outcome, "started");
  assert.ok(!(await threadTexts(paseo, "LW-2")).includes("Never mind this"));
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
  // A choice names its model, which the new agent runs; a bare provider runs its default model.
  assert.deepEqual(await call("multica.issue.assign", { issueId: "LW-1", agentId: "fake-agent/echo-mini" }, paseo), { assigneeName: "Fake agent" });
  assert.equal(paseo.created.agents[0]!.workspaceId, "wks_aaaa000000000001");
  assert.deepEqual((paseo.created.agents[0]!.options as { config: unknown }).config, { provider: "fake-agent/echo-mini" });
  await call("multica.issue.assign", { issueId: "LW-1", agentId: "fake-agent" }, paseo);
  assert.deepEqual((paseo.created.agents[1]!.options as { config: unknown }).config, { provider: "fake-agent/echo-1" });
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
  await assert.rejects(handlers.get("multica.issue.quick-create")!.handler({ connection: "paseo", agentId: "fake-agent", prompt: "x", projectId: null }, { paseo }), (error: Error) => error instanceof NotSupportedError);
  // The inbox's read and archive marks are the plugin's own, so they work on a read-only Paseo too.
  assert.deepEqual(await call("multica.inbox.action", { issueId: "LW-1", notificationId: "n1", action: "read", until: null }, paseo), { ok: true });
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

// ---- The inbox (issue #90): rows from agent events, read/archive/snooze, permissions, push, live ----

const FINISHED_AGENT = "11111111-1111-4111-8111-111111111111";
const QUESTION_AGENT = "44444444-4444-4444-8444-444444444444";
const FAILED_AGENT = "66666666-6666-4666-8666-666666666666";
const WAITING_AGENT = "55555555-5555-4555-8555-555555555555";

function inboxPaseo(options: Parameters<typeof stubPaseo>[0] = {}): StubPaseo {
  const base = AGENTS[0]!;
  const at = (time: string) => `2026-03-02T${time}.000Z`;
  const line = (seq: number, time: string, turnId: string | undefined, item: TimelineEntry["item"]): TimelineEntry => ({ item, timestamp: at(time), seqStart: seq, ...(turnId ? { turnId } : {}) });
  return stubPaseo({
    agents: [
      ...AGENTS,
      { ...base, id: QUESTION_AGENT, workspaceId: "wks_aaaa000000000003", createdAt: at("09:19:00"), updatedAt: at("09:21:00") },
      { ...base, id: FAILED_AGENT, workspaceId: "wks_aaaa000000000002", status: "error", lastError: "2 of 20 runs failed", createdAt: at("10:30:00"), updatedAt: at("10:31:00") },
      {
        ...base,
        id: WAITING_AGENT,
        workspaceId: "wks_bbbb000000000001",
        status: "running",
        activeTurn: { turnId: "turn-1", startedAt: at("10:40:00") },
        pendingPermissions: [{ id: "permission-1", name: "shell", title: "Run ./scripts/rotate-keys --env staging", description: "Rotates the staging keys." }],
        attentionTimestamp: at("10:41:00"),
        createdAt: at("10:39:00"),
        updatedAt: at("10:41:00"),
      },
    ],
    timelines: {
      [QUESTION_AGENT]: [
        line(1, "09:20:00", "turn-1", { type: "user_message", text: "Suggest searches as the user types." }),
        line(2, "09:21:00", "turn-1", { type: "assistant_message", text: "Suggestions come from the most common searches.\nShould they include out-of-stock products?" }),
      ],
      [FAILED_AGENT]: [
        line(1, "10:30:00", "turn-1", { type: "user_message", text: "Find the flaky payment test." }),
        line(2, "10:31:00", undefined, { type: "assistant_message", text: "[System Error] 2 of 20 runs failed" }),
      ],
      [WAITING_AGENT]: [
        line(1, "10:40:00", "turn-1", { type: "user_message", text: "Rotate the staging API keys." }),
        line(2, "10:40:05", "turn-1", { type: "tool_call", name: "shell", status: "running", detail: { type: "shell", command: "./scripts/rotate-keys --env staging" } }),
      ],
    },
    ...options,
  });
}

const inbox = async (paseo: StubPaseo, filter = "inbox") => (await call("multica.inbox.list", { filter }, paseo)) as any[];
const keys = (rows: any[]) => rows.map((row) => row.identifier);
const act = (paseo: StubPaseo, row: any, action: string, until: string | null = null) => call("multica.inbox.action", { issueId: row.issueId, notificationId: row.notificationId, action, until }, paseo);

test("inbox: one row per ticket from its newest agent event, newest first, in the Multica shapes", async () => {
  const paseo = inboxPaseo();
  const rows = await inbox(paseo);
  assert.deepEqual(keys(rows), ["SA-1", "LW-2", "LW-3", "LW-1"]);
  assert.deepEqual(
    rows.map((row) => [row.kind, row.preview, row.read]),
    [
      ["permission_requested", "Fake agent is waiting for permission: Run ./scripts/rotate-keys --env staging", false],
      ["agent_failed", "Fake agent failed: 2 of 20 runs failed", false],
      ["agent_question", "Fake agent asked: Should they include out-of-stock products?", false],
      ["agent_finished", "Fake agent finished: A 429 waits for Retry-After.", false],
    ],
  );
  assert.deepEqual(rows[3].actor, { name: "Fake agent", kind: "agent", emoji: null, id: "11111111-1111-4111-8111-111111111111" });
  // Issue #138: the row carries its ticket's project for the Project filter.
  assert.ok(rows.every((row) => row.project === null || (typeof row.project.id === "string" && row.project.name.length > 0)));
  assert.equal(rows[3].commentId, "11111111-1111-4111-8111-111111111111-c6");
  assert.deepEqual(rows[3].status, { name: "In Review", category: "in_review" });
  // LW-2's other agent is still working: the row carries the Working badge.
  assert.equal(rows[1].activity.state, "running");
  assert.deepEqual(await call("multica.inbox.count", {}, paseo), { unread: 4 });
  assert.deepEqual(await inbox(paseo, "snoozed"), []);
  assert.deepEqual(await inbox(paseo, "archived"), []);
});

test("inbox: read, unread, archive, unarchive, snooze, unsnooze, each undone exactly", async () => {
  const paseo = inboxPaseo();
  const { readStore } = await import("./local-store.ts");
  const [waiting, failed, question, finished] = await inbox(paseo);
  await act(paseo, finished, "read");
  assert.equal((await inbox(paseo)).find((row) => row.identifier === "LW-1").read, true);
  assert.deepEqual(await call("multica.inbox.count", {}, paseo), { unread: 3 });
  await act(paseo, question, "done");
  assert.deepEqual(keys(await inbox(paseo)), ["SA-1", "LW-2", "LW-1"]);
  assert.deepEqual(keys(await inbox(paseo, "archived")), ["LW-3"]);
  await act(paseo, waiting, "snooze", "3h");
  assert.deepEqual(keys(await inbox(paseo)), ["LW-2", "LW-1"]);
  assert.deepEqual(keys(await inbox(paseo, "snoozed")), ["SA-1"]);
  assert.deepEqual(await call("multica.inbox.count", {}, paseo), { unread: 1 });
  // Undo each, in reverse.
  await act(paseo, waiting, "unsnooze");
  await act(paseo, question, "unarchive");
  await act(paseo, finished, "unread");
  assert.deepEqual(keys(await inbox(paseo)), ["SA-1", "LW-2", "LW-3", "LW-1"]);
  assert.equal((await inbox(paseo)).every((row) => !row.read), true);
  assert.deepEqual((await readStore()).inbox, {});
  // A ticket can be named by its key too, as the ticket screen does.
  await call("multica.inbox.action", { issueId: "LW-2", notificationId: failed.notificationId, action: "read", until: null }, paseo);
  assert.equal((await inbox(paseo)).find((row) => row.identifier === "LW-2").read, true);
});

test("inbox: a newer event on the ticket replaces its row and comes in unread, even after archive", async () => {
  const paseo = inboxPaseo();
  const before = (await inbox(paseo)).find((row) => row.identifier === "LW-1");
  await act(paseo, before, "read");
  await act(paseo, before, "done");
  assert.equal(keys(await inbox(paseo)).includes("LW-1"), false);
  await call("multica.comment.add", { issueId: "LW-1", content: "Log each retry too.", parentId: null, clientId: "c-1" }, paseo);
  // Working on it: the row stays archived until the agent has something new.
  assert.equal(keys(await inbox(paseo)).includes("LW-1"), false);
  paseo.finishTurn(FINISHED_AGENT);
  const after = (await inbox(paseo)).find((row) => row.identifier === "LW-1");
  assert.notEqual(after.notificationId, before.notificationId);
  assert.equal(after.read, false);
  assert.equal(after.preview, "Fake agent finished: Done.");
  assert.deepEqual(keys(await inbox(paseo, "archived")), []);
});

test("inbox: bulk actions over the Inbox tab, as Multica's", async () => {
  const paseo = inboxPaseo();
  const [, , question] = await inbox(paseo);
  await act(paseo, question, "read");
  await call("multica.inbox.bulk", { action: "archive_read" }, paseo);
  assert.deepEqual(keys(await inbox(paseo, "archived")), ["LW-3"]);
  await call("multica.issue.status", { issueId: "LW-1", status: "done" }, paseo);
  await call("multica.inbox.bulk", { action: "archive_completed" }, paseo);
  assert.deepEqual(keys(await inbox(paseo)), ["SA-1", "LW-2"]);
  await call("multica.inbox.bulk", { action: "read_all" }, paseo);
  assert.deepEqual(await call("multica.inbox.count", {}, paseo), { unread: 0 });
  await call("multica.inbox.bulk", { action: "archive_all" }, paseo);
  assert.deepEqual(await inbox(paseo), []);
  assert.deepEqual(keys(await inbox(paseo, "archived")), ["SA-1", "LW-2", "LW-3", "LW-1"]);
});

test("inbox: a bulk action over some rows leaves the others as they were (issue #138)", async () => {
  const paseo = inboxPaseo();
  const rows = await inbox(paseo);
  const [first, second] = rows;
  const pick = (list: typeof rows) => list.map((row) => ({ issueId: row.issueId, notificationId: row.notificationId }));
  await call("multica.inbox.bulk-rows", { action: "read", rows: pick([first]) }, paseo);
  const after = await inbox(paseo);
  assert.deepEqual(after.map((row) => [row.identifier, row.read]), rows.map((row) => [row.identifier, row.identifier === first.identifier]));
  await call("multica.inbox.bulk-rows", { action: "archive", rows: pick([second]) }, paseo);
  assert.deepEqual(keys(await inbox(paseo, "archived")), [second.identifier]);
  assert.deepEqual(keys(await inbox(paseo)), keys(rows).filter((key) => key !== second.identifier));
});

test("inbox filter options on a local connection: its labels, projects, statuses and assignees, no Me (issue #138)", async () => {
  const paseo = inboxPaseo();
  const catalog = await call("multica.inbox.filter-options", {}, paseo);
  assert.ok(catalog.statuses.length > 0);
  assert.ok(catalog.projects.length > 0);
  assert.equal(catalog.me, null);
  const rows = await inbox(paseo);
  // Every row's label and project is one the catalog offers.
  const labels = new Set(catalog.labels.map((label: { name: string }) => label.name));
  const projects = new Set(catalog.projects.map((project: { name: string }) => project.name));
  for (const row of rows) {
    for (const label of row.labels ?? []) assert.ok(labels.has(label.name), label.name);
    if (row.project) assert.ok(projects.has(row.project.name), row.project.name);
  }
});

test("permissions: shown on the ticket, answered through Paseo, and the row counts as read", async () => {
  const paseo = inboxPaseo();
  const activity = await call("multica.ticket.activity", { issueId: "SA-1" }, paseo);
  assert.deepEqual(activity.permissions, [{ agentId: WAITING_AGENT, agentName: "Fake agent", requestId: "permission-1", title: "Run ./scripts/rotate-keys --env staging", description: "Rotates the staging keys.", at: "2026-03-02T10:41:00.000Z" }]);
  assert.deepEqual((await call("multica.ticket.activity", { issueId: "LW-1" }, paseo)).permissions, []);
  await call("multica.permission.respond", { issueId: "SA-1", agentId: WAITING_AGENT, requestId: "permission-1", allow: true }, paseo);
  assert.deepEqual(paseo.permissionAnswers, [{ agentId: WAITING_AGENT, requestId: "permission-1", behavior: "allow" }]);
  assert.deepEqual((await call("multica.ticket.activity", { issueId: "SA-1" }, paseo)).permissions, []);
  // Its agent is working again, with nothing finished yet: no row for SA-1 until it has something new.
  assert.equal(keys(await inbox(paseo)).includes("SA-1"), false);
  await assert.rejects(call("multica.permission.respond", { issueId: "SA-1", agentId: "nobody", requestId: "permission-1", allow: false }, paseo), /isn't on this ticket/);
  await assert.rejects(call("multica.permission.respond", { issueId: "SA-1", agentId: WAITING_AGENT, requestId: "x", allow: false }, inboxPaseo({ readOnly: true })), /doesn't let plugins answer permissions/);
});

test("pull requests the plugin already knows of make their own rows; nothing asks GitHub for the inbox", async () => {
  const paseo = inboxPaseo();
  const pr = { repo: "lumen-demo/checkout-web", number: 101, title: "Retry slow payment calls", url: "https://github.com/lumen-demo/checkout-web/pull/101", state: "OPEN", isDraft: false, additions: 1, deletions: 1, changedFiles: 1, reviewDecision: "REVIEW_REQUIRED", mergeStateStatus: "CLEAN", checks: { passed: 2, skipped: 0, failed: 0, pending: 0 }, canAdminMerge: false, canEnableAutoMerge: false, canDisableAutoMerge: false, autoMergeOn: false, mergeMethod: "squash", headSha: "abc123def456", error: null };
  assert.equal(backend.rememberPrs("wks-aaaa000000000001", [pr], "2026-03-02T11:00:00.000Z"), true);
  assert.equal(backend.rememberPrs("wks-aaaa000000000001", [pr], "2026-03-02T11:30:00.000Z"), false);
  const row = (await inbox(paseo))[0];
  assert.deepEqual([row.identifier, row.kind, row.preview, row.at], ["LW-1", "pr_review", "Pull request #101 needs your review", "2026-03-02T11:00:00.000Z"]);
});

async function until<T>(read: () => T | undefined, ms = 2_000): Promise<T> {
  const end = Date.now() + ms;
  for (;;) {
    const value = read();
    if (value !== undefined) return value;
    if (Date.now() > end) throw new Error("timed out");
    await new Promise((done) => setTimeout(done, 10));
  }
}

test("push: a finished turn and a permission are pushed once each, through the existing settings", async () => {
  const { localPushHooks } = await import("./watch/local-push.ts");
  const paseo = inboxPaseo();
  const hooks = new Map<string, (payload: unknown, context: unknown) => Promise<unknown>>();
  const sent: any[] = [];
  const sender = { prefs: async () => ({ enabled: true, onlyNeedsMe: false, kinds: contracts.DEFAULT_PUSH_KINDS }), send: async (message: unknown) => (sent.push(message), true), rateLimited: () => false };
  const log = console.log;
  console.log = () => {};
  const { listen } = await import("./watch/hub.ts");
  const { connectionKey } = await import("./connection.ts");
  const told: string[][] = [];
  const stopListening = listen(connectionKey(LOCAL), (event: { topics: string[] }) => void told.push(event.topics));
  try {
    localPushHooks({ addHook: ((name: string, handler: never) => (hooks.set(name, handler), () => {})) as never }, { list: async () => [LOCAL] }, sender);
    const agent = { id: FINISHED_AGENT, workspaceId: "wks_aaaa000000000001", provider: "fake-agent", background: false };
    await call("multica.comment.add", { issueId: "LW-1", content: "Log each retry too.", parentId: null, clientId: "c-2" }, paseo);
    paseo.finishTurn(FINISHED_AGENT);
    await hooks.get("agent.turn.after")!({ agent, turnId: "turn-3", outcome: { kind: "completed" } }, { paseo });
    const first = await until(() => sent[0]);
    assert.equal(first.title, "LW-1 · Fake agent finished");
    assert.equal(first.body, "Retry timeouts on checkout\nDone.");
    assert.deepEqual(first.open.params, { issueId: "wks-aaaa000000000001", scope: "all", connection: "paseo", latest: first.key.slice("local:".length) });
    // The open lists are told once the finished turn has been read (the stream may have looked before).
    await until(() => told.find((topics) => topics.includes("inbox") && topics.includes("issue:wks-aaaa000000000001")));
    // The same event again (a second hook, a repeat): not pushed twice. A stopped turn: nothing.
    await hooks.get("agent.turn.after")!({ agent, turnId: "turn-3", outcome: { kind: "completed" } }, { paseo });
    await hooks.get("agent.turn.after")!({ agent, turnId: "turn-3", outcome: { kind: "canceled", reason: "stopped" } }, { paseo });
    await new Promise((done) => setTimeout(done, 600));
    assert.equal(sent.length, 1);
    // A permission: pushed as the agent waiting on you, unless you have already read it.
    const waiting = { id: WAITING_AGENT, workspaceId: "wks_bbbb000000000001", provider: "fake-agent" };
    await hooks.get("agent.permission.before")!({ agent: waiting, request: { id: "permission-2", name: "shell", kind: "tool", title: "Run ./deploy" } }, { paseo });
    const second = await until(() => sent[1]);
    assert.equal(second.title, "SA-1 · Fake agent needs permission");
    assert.equal(second.body, "Export incident history\nRun ./deploy");
    const { permissionEventId } = await import("./local-inbox.ts");
    await call("multica.inbox.action", { issueId: "SA-1", notificationId: permissionEventId(WAITING_AGENT, "permission-3"), action: "read", until: null }, paseo);
    await hooks.get("agent.permission.before")!({ agent: waiting, request: { id: "permission-3", name: "shell", kind: "tool", title: "Run ./deploy --prod" } }, { paseo });
    await new Promise((done) => setTimeout(done, 100));
    assert.equal(sent.length, 2);
  } finally {
    console.log = log;
    stopListening();
  }
});

test("push: a host with no local connection pushes nothing for local agents (the settings say so)", async () => {
  const { localPushHooks } = await import("./watch/local-push.ts");
  const paseo = inboxPaseo();
  const hooks = new Map<string, (payload: unknown, context: unknown) => Promise<unknown>>();
  const sent: unknown[] = [];
  const sender = { prefs: async () => ({ enabled: true, onlyNeedsMe: false, kinds: contracts.ALL_PUSH_KINDS }), send: async (message: unknown) => (sent.push(message), true), rateLimited: () => false };
  localPushHooks({ addHook: ((name: string, handler: never) => (hooks.set(name, handler), () => {})) as never }, { list: async () => [{ id: "default", label: "Lumen", profile: null, workspaceId: null }] }, sender);
  await hooks.get("agent.permission.before")!({ agent: { id: WAITING_AGENT, workspaceId: "wks_bbbb000000000001", provider: "fake-agent" }, request: { id: "permission-9", name: "shell", kind: "tool", title: "Run ./deploy" } }, { paseo });
  await hooks.get("agent.turn.after")!({ agent: { id: FINISHED_AGENT, workspaceId: "wks_aaaa000000000001", provider: "fake-agent", background: false }, turnId: "turn-9", outcome: { kind: "completed" } }, { paseo });
  await new Promise((done) => setTimeout(done, 700));
  assert.equal(sent.length, 0);
});

test("live: an agent changing state reaches the subscriber within a moment, inbox included", async () => {
  const { watchLocal } = await import("./watch/local-live.ts");
  const paseo = inboxPaseo({ streaming: true });
  const events: { topics: string[]; at: number }[] = [];
  const abort = new AbortController();
  watchLocal(paseo, (event) => void events.push({ ...event, at: Date.now() }), abort.signal, { pollMs: 60_000, fallbackPollMs: 60_000, settleMs: 20 });
  await until(() => (paseo.streams === 2 ? true : undefined));
  await new Promise((done) => setTimeout(done, 50));
  const agent = paseo.agent(QUESTION_AGENT);
  agent.updatedAt = new Date().toISOString();
  agent.status = "running";
  const changedAt = Date.now();
  paseo.changed();
  const event = await until(() => events.find((item) => item.topics.length > 0));
  assert.deepEqual(event.topics, ["issues", "runs", "inbox", "issue:wks-aaaa000000000003"]);
  assert.ok(event.at - changedAt < 500, `took ${event.at - changedAt} ms`);
  abort.abort();
  await until(() => (paseo.streams === 0 ? true : undefined));
});

test("live: the subscription stays open until the subscriber goes (the SDK closes it when the handler settles)", async () => {
  const paseo = inboxPaseo({ streaming: true });
  const events: { topics: string[] }[] = [];
  const abort = new AbortController();
  const entry = handlers.get("multica.live");
  assert.ok(entry);
  let settled = false;
  const running = entry.handler({ connection: "paseo" }, { paseo, signal: abort.signal, push: async (event: { topics: string[] }) => void events.push(event) }).finally(() => (settled = true));
  await until(() => (paseo.streams === 2 ? true : undefined));
  await new Promise((done) => setTimeout(done, 300));
  assert.equal(settled, false, "the handler returned while the subscriber was still there");
  paseo.agent(QUESTION_AGENT).updatedAt = new Date().toISOString();
  paseo.changed();
  await until(() => events.find((event) => event.topics.includes("inbox")));
  abort.abort();
  await running;
  assert.equal(settled, true);
});

test("pull requests: the list and the inbox learn the workspaces' PRs on their own, at most once a minute", async () => {
  const { WORKSPACES } = await import("./paseo-fixtures.ts");
  const workspaces = structuredClone(WORKSPACES);
  const pr = (url: string) => ({ pullRequest: { url, state: "open", isMerged: false } });
  workspaces[0]!.githubRuntime = pr("https://github.com/lumen-demo/checkout-web/pull/101");
  workspaces[1]!.githubRuntime = pr("https://github.com/lumen-demo/status-page/pull/7");
  const paseo = stubPaseo({ workspaces });
  const calls = () => (existsSync(process.env.FAKE_GH_LOG!) ? readFileSync(process.env.FAKE_GH_LOG!, "utf8").trim().split("\n").length : 0);
  // The inbox starts a read in the background; no ticket page has been opened.
  await call("multica.inbox.list", { filter: "inbox" }, paseo);
  for (let i = 0; i < 100 && calls() === 0; i++) await new Promise((done) => setTimeout(done, 20));
  const list = await call("multica.pr.list", {}, paseo);
  assert.deepEqual(list.rows.map((row: any) => [row.identifier, `${row.repo}#${row.number}`]).sort(), [["LW-1", "lumen-demo/checkout-web#101"], ["LW-2", "lumen-demo/status-page#7"]]);
  const rows = await call("multica.inbox.list", { filter: "inbox" }, paseo);
  const lw1 = rows.find((row: any) => row.identifier === "LW-1");
  assert.equal(lw1.kind, "pr_checks_failed");
  assert.match(lw1.preview, /failing check/);
  // Cached for a minute: one GitHub request so far, however often the list and inbox are read.
  const before = calls();
  await call("multica.pr.list", {}, paseo);
  await call("multica.inbox.count", {}, paseo);
  assert.equal(calls(), before);
  await call("multica.pr.list", { refresh: true }, paseo);
  assert.equal(calls(), before + 1);
});

test("live: a snoozed row comes back when its snooze runs out, not at the next poll", async () => {
  const { watchLocal } = await import("./watch/local-live.ts");
  const paseo = inboxPaseo({ streaming: true });
  process.env.PASEO_MULTICA_SNOOZE_SECONDS = "1";
  try {
    const events: { topics: string[]; at: number }[] = [];
    const abort = new AbortController();
    watchLocal(paseo, (event) => void events.push({ ...event, at: Date.now() }), abort.signal, { pollMs: 60_000, fallbackPollMs: 60_000, settleMs: 20 });
    await until(() => (paseo.streams === 2 ? true : undefined));
    const [row] = await inbox(paseo);
    const snoozedAt = Date.now();
    await call("multica.inbox.action", { issueId: row.issueId, notificationId: row.notificationId, action: "snooze", until: "1h" }, paseo);
    assert.equal((await inbox(paseo)).some((item: any) => item.issueId === row.issueId), false);
    const back = await until(() => events.find((event) => event.topics.includes("inbox") && event.at - snoozedAt >= 1000), 4_000);
    assert.ok(back.at - snoozedAt < 2_000, `came back after ${back.at - snoozedAt} ms`);
    assert.equal((await inbox(paseo)).some((item: any) => item.issueId === row.issueId), true);
    abort.abort();
  } finally {
    delete process.env.PASEO_MULTICA_SNOOZE_SECONDS;
  }
});

test("live: a page opened on a draft hears its ticket after it starts (topics under the draft's id too)", async () => {
  const { localFingerprints, changedTopics } = await import("./watch/local-live.ts");
  const paseo = stubPaseo();
  const created = await draft(paseo);
  await call("multica.issue.assign", { issueId: created.identifier, agentId: "fake-agent" }, paseo);
  const [made] = paseo.created.workspaces;
  const before = await localFingerprints(paseo);
  const agent = paseo.created.agents[0]!;
  paseo.agent(agent.id).updatedAt = new Date(Date.now() + 1000).toISOString();
  const topics = changedTopics(before, await localFingerprints(paseo));
  assert.ok(topics.includes(`issue:${contracts.recordId.parse(made!.id.replace(/_/g, "-"))}`), JSON.stringify(topics));
  assert.ok(topics.includes(`issue:${created.id}`), JSON.stringify(topics));
  assert.deepEqual(backend.ticketTopics(made!.id.replace(/_/g, "-")), [`issue:${made!.id.replace(/_/g, "-")}`, `issue:${created.id}`]);
});

test("chat (issue #106): a Paseo that can't start an agent outside a workspace says so, so the client hides Chat", async () => {
  const old = stubPaseo({ noChat: true });
  const answer = await call("multica.chats", {}, old);
  assert.equal(answer.supported, false);
  assert.match(answer.reason, /update Paseo to chat/);
  assert.deepEqual(answer.chats, []);
  for (const [name, input] of [
    ["multica.chat", { chatId: "c1" }],
    ["multica.chat.create", { agentId: "fake-agent" }],
    ["multica.chat.send", { chatId: "c1", content: "hi", clientId: "chat-local-0001" }],
    ["multica.chat.read", { chatId: "c1" }],
    ["multica.chat.archive", { chatId: "c1", archived: true }],
    ["multica.chat.stop", { chatId: "c1" }],
  ] as const) {
    await assert.rejects(handlers.get(name)!.handler({ connection: "paseo", ...input }, { paseo: old }), (error: Error) => error instanceof NotSupportedError && /update Paseo/.test(error.message), name);
  }
});

// ---- Chat on a local connection (issue #106) ----

async function idle() {
  await (await import("./paseo-chat.ts")).chatQueuesIdle();
}

async function startChat(paseo: StubPaseo, input: Record<string, unknown> = { agentId: "fake-agent/echo-1" }) {
  const chat = await call("multica.chat.create", input, paseo);
  return { chat, agentId: paseo.created.agents.at(-1)!.id };
}

test("chat: New chat starts a background agent in the plugin's scratch folder, marked as a chat, never a ticket", async () => {
  const paseo = stubPaseo();
  const before = (await call("multica.issues", { projectIds: null }, paseo)).length;
  const { chat, agentId } = await startChat(paseo);
  const options = paseo.created.agents[0]!.options as { cwd: string; background: boolean; config: { provider: string }; metadata: Record<string, { createdAt: string; projectId?: string }> };
  assert.equal(options.cwd, join(dir, "data", "chats"));
  assert.ok(existsSync(options.cwd));
  assert.equal(options.background, true);
  assert.equal(options.config.provider, "fake-agent/echo-1");
  assert.equal(typeof options.metadata["multica.chat"]!.createdAt, "string");
  assert.equal(chat.id, agentId);
  assert.equal(chat.title, "New chat");
  assert.equal(chat.agentName, "Fake agent");
  assert.equal(chat.agentId, "fake-agent/echo-1");
  assert.equal(chat.projectId, null);
  assert.equal(chat.unread, 0);
  const list = await call("multica.chats", {}, paseo);
  assert.equal(list.supported, true);
  assert.deepEqual(list.chats.map((item: { id: string }) => item.id), [agentId]);
  // Not a ticket: not on the board, the Agents page, the inbox or Working, nor its folder a project.
  assert.equal((await call("multica.issues", { projectIds: null }, paseo)).length, before);
  assert.equal((await call("multica.agents", {}, paseo)).flatMap((row: { activeRuns: unknown[] }) => row.activeRuns).length, 1);
  assert.equal((await call("multica.inbox.list", { filter: "inbox" }, paseo)).some((row: { chatId?: string }) => row.chatId), false);
  // A model picked by its bare provider gets the default model; one that isn't there is refused.
  await startChat(paseo, { agentId: "fake-agent" });
  assert.equal((paseo.created.agents[1]!.options as { config: { provider: string } }).config.provider, "fake-agent/echo-1");
  await assert.rejects(call("multica.chat.create", { agentId: "claude/opus" }, paseo), /isn't available/);
});

test("chat: a chat at a project runs in the project's folder, and Make this a ticket gets that project", async () => {
  const paseo = stubPaseo();
  const projectId = "prj-0a1b2c3d4e5f6071";
  const { chat } = await startChat(paseo, { agentId: "fake-agent/echo-mini", projectId });
  assert.equal((paseo.created.agents[0]!.options as { cwd: string }).cwd, "/srv/code/lumen-web");
  assert.equal(chat.projectId, projectId);
  assert.equal(chat.projectName, "lumen-web");
  assert.equal(chat.agentId, "fake-agent/echo-mini");
  await assert.rejects(call("multica.chat.create", { agentId: "fake-agent", projectId: "prj-gone" }, paseo), /isn't on this host/);
});

test("chat: a message starts a turn, its reply is unread until read, and a repeat under the same outbox id posts once", async () => {
  const paseo = stubPaseo();
  const { chat, agentId } = await startChat(paseo);
  const sent = await call("multica.chat.send", { chatId: chat.id, content: "What does the retry do?", clientId: "chat-0001-aaaa" }, paseo);
  assert.equal(sent.queued, false);
  assert.deepEqual(paseo.sends.map((item) => [item.text, item.messageId, item.delivered]), [["What does the retry do?", "paseo-chat-0001-aaaa", "turn"]]);
  let open = await call("multica.chat", { chatId: chat.id }, paseo);
  assert.equal(open.chat.title, "What does the retry do?");
  assert.equal(open.turn.state, "running");
  assert.equal(open.messages[0].id, sent.id);
  assert.equal(open.chat.replying, true);
  // The same entry again (a reload mid-send): nothing new reaches Paseo.
  const again = await call("multica.chat.send", { chatId: chat.id, content: "What does the retry do?", clientId: "chat-0001-aaaa", retry: true }, paseo);
  assert.equal(again.replayed, true);
  assert.equal(again.id, sent.id);
  assert.equal(paseo.sends.length, 1);
  paseo.finishTurn(agentId, "It tries twice, 1 s then 3 s apart.");
  open = await call("multica.chat", { chatId: chat.id }, paseo);
  assert.equal(open.turn, null);
  assert.deepEqual(open.messages.map((message: { fromAgent: boolean; content: string }) => [message.fromAgent, message.content]), [[false, "What does the retry do?"], [true, "It tries twice, 1 s then 3 s apart."]]);
  assert.equal(typeof open.messages[1].elapsedMs, "number");
  assert.equal(open.chat.unread, 1);
  assert.equal(open.chat.lastMessage.fromAgent, true);
  await call("multica.chat.read", { chatId: chat.id }, paseo);
  assert.equal((await call("multica.chats", {}, paseo)).chats[0].unread, 0);
  // A long first message names the chat in 29 characters and an ellipsis.
  const other = await startChat(paseo);
  await call("multica.chat.send", { chatId: other.chat.id, content: "Summarise what changed in the checkout this week", clientId: "chat-0002-aaaa" }, paseo);
  assert.equal((await call("multica.chat", { chatId: other.chat.id }, paseo)).chat.title, "Summarise what changed in the…");
});

test("chat: two messages sent during a turn each get a turn of their own, in order, once each", async () => {
  const paseo = stubPaseo();
  const { chat, agentId } = await startChat(paseo);
  await call("multica.chat.send", { chatId: chat.id, content: "First", clientId: "chat-0010-aaaa" }, paseo);
  const second = await call("multica.chat.send", { chatId: chat.id, content: "Second", clientId: "chat-0011-aaaa" }, paseo);
  const third = await call("multica.chat.send", { chatId: chat.id, content: "Third", clientId: "chat-0012-aaaa" }, paseo);
  assert.equal(second.queued, true);
  assert.equal(third.queued, true);
  // One in Paseo's queue (it would fold several into one turn); the next waits in the plugin's.
  assert.deepEqual(paseo.queueOf(agentId).items.map((item) => item.text), ["Second"]);
  assert.deepEqual(paseo.sends.map((item) => item.text), ["First", "Second"]);
  let open = await call("multica.chat", { chatId: chat.id }, paseo);
  assert.deepEqual(open.messages.map((message: { content: string; queued: boolean }) => [message.content, message.queued]), [["First", false], ["Second", true], ["Third", true]]);
  assert.equal(open.messages[2].id, third.id);
  for (const reply of ["One", "Two", "Three"]) {
    paseo.finishTurn(agentId, reply);
    // The turn's end moves the queue on (Paseo's hook, or the next look).
    await call("multica.chat", { chatId: chat.id }, paseo);
    await idle();
  }
  open = await call("multica.chat", { chatId: chat.id }, paseo);
  assert.deepEqual(open.messages.map((message: { fromAgent: boolean; content: string }) => `${message.fromAgent ? "agent" : "you"}: ${message.content}`), ["you: First", "agent: One", "you: Second", "agent: Two", "you: Third", "agent: Three"]);
  assert.equal(open.turn, null);
  assert.deepEqual(paseo.sends.map((item) => [item.text, item.delivered]), [["First", "turn"], ["Second", "queued"], ["Third", "queued"]]);
});

test("chat: a failed turn says why, Stop ends a turn and the next message goes on, archive and restore", async () => {
  const paseo = stubPaseo({ sdkStop: true });
  const { chat, agentId } = await startChat(paseo);
  await call("multica.chat.send", { chatId: chat.id, content: "Run the slow tests", clientId: "chat-0020-aaaa" }, paseo);
  paseo.failTurn(agentId, "the test runner crashed");
  let open = await call("multica.chat", { chatId: chat.id }, paseo);
  const failed = open.messages.at(-1);
  assert.equal(failed.fromAgent, true);
  assert.equal(failed.failure, "the test runner crashed");
  assert.equal(open.chat.lastMessage.failed, true);
  // Stop: the running turn ends; the message queued behind it goes on as its own turn.
  await call("multica.chat.send", { chatId: chat.id, content: "Try the fast ones", clientId: "chat-0021-aaaa" }, paseo);
  await call("multica.chat.send", { chatId: chat.id, content: "Then the rest", clientId: "chat-0022-aaaa" }, paseo);
  open = await call("multica.chat", { chatId: chat.id }, paseo);
  assert.deepEqual(open.stop, { available: true, reason: null });
  await call("multica.chat.stop", { chatId: chat.id }, paseo);
  await idle();
  assert.deepEqual(paseo.stops, [agentId]);
  open = await call("multica.chat", { chatId: chat.id }, paseo);
  assert.equal(open.messages.find((message: { content: string }) => message.content === "Stopped before it replied.")?.fromAgent, true);
  assert.equal(open.turn.state, "running");
  assert.deepEqual(open.messages.filter((message: { queued: boolean }) => !message.queued).map((message: { content: string }) => message.content).at(-1), "Then the rest");
  paseo.finishTurn(agentId, "All green.");
  await assert.rejects(call("multica.chat.stop", { chatId: chat.id }, paseo), /isn't replying/);
  // Archive: in the store, the agent left as it is; an archived chat takes no message until restored.
  await call("multica.chat.archive", { chatId: chat.id, archived: true }, paseo);
  assert.deepEqual((await call("multica.chats", {}, paseo)).chats, []);
  assert.equal((await call("multica.chats", { archived: true }, paseo)).chats[0].archived, true);
  await assert.rejects(call("multica.chat.send", { chatId: chat.id, content: "More", clientId: "chat-0023-aaaa" }, paseo), /archived/);
  await call("multica.chat.archive", { chatId: chat.id, archived: false }, paseo);
  assert.equal((await call("multica.chats", {}, paseo)).chats.length, 1);
  assert.equal(paseo.archived.length, 0);
  await assert.rejects(call("multica.chat", { chatId: "55555555-5555-4555-8555-999999999999" }, paseo), /HTTP 404/);
});

test("chat: a permission the agent asks shows in the chat and as an inbox row that opens the chat; answering marks it read", async () => {
  const paseo = stubPaseo();
  const { chat, agentId } = await startChat(paseo);
  await call("multica.chat.send", { chatId: chat.id, content: "Clean the build folder", clientId: "chat-0030-aaaa" }, paseo);
  paseo.ask(agentId, { id: "perm-1", title: "Run rm -rf build", description: "The agent wants to delete build/." });
  const open = await call("multica.chat", { chatId: chat.id }, paseo);
  assert.deepEqual(open.permissions.map((item: { title: string; agentId: string }) => [item.title, item.agentId]), [["Run rm -rf build", agentId]]);
  const rows = await call("multica.inbox.list", { filter: "inbox" }, paseo);
  const row = rows.find((item: { chatId?: string }) => item.chatId === chat.id);
  assert.equal(row.issueId, contracts.chatInboxId(chat.id));
  assert.equal(row.read, false);
  assert.equal(row.activity.state, "waiting");
  assert.match(row.preview, /waiting for permission: Run rm -rf build/);
  assert.equal(row.title, "Clean the build folder");
  const count = (await call("multica.inbox.count", {}, paseo)).unread;
  // Snooze and archive work on the row as on a ticket's.
  await call("multica.inbox.action", { issueId: row.issueId, notificationId: row.notificationId, action: "done", until: null }, paseo);
  assert.equal((await call("multica.inbox.count", {}, paseo)).unread, count - 1);
  await call("multica.inbox.action", { issueId: row.issueId, notificationId: row.notificationId, action: "unarchive", until: null }, paseo);
  await call("multica.permission.respond", { issueId: row.issueId, agentId, requestId: "perm-1", allow: false }, paseo);
  assert.deepEqual(paseo.permissionAnswers, [{ agentId, requestId: "perm-1", behavior: "deny" }]);
  // Answered: no longer asking, so its row is gone.
  assert.equal((await call("multica.inbox.list", { filter: "inbox" }, paseo)).some((item: { chatId?: string }) => item.chatId), false);
  assert.deepEqual((await call("multica.chat", { chatId: chat.id }, paseo)).permissions, []);
});

test("chat: live updates tell the chat and the chat list, not the board, when a chat's agent moves", async () => {
  const { localFingerprints, changedTopics } = await import("./watch/local-live.ts");
  const { readStore } = await import("./local-store.ts");
  const paseo = stubPaseo();
  const { chat, agentId } = await startChat(paseo);
  const before = await localFingerprints(paseo, await readStore());
  await call("multica.chat.send", { chatId: chat.id, content: "Hello", clientId: "chat-0040-aaaa" }, paseo);
  const topics = changedTopics(before, await localFingerprints(paseo, await readStore()));
  assert.deepEqual(topics, ["chats", `chat:${chat.id}`, "inbox"]);
  paseo.finishTurn(agentId, "Hi.");
  const after = changedTopics(before, await localFingerprints(paseo, await readStore()));
  assert.equal(after.includes("issues"), false);
});

// ---- Images (SWE-1658) ----

const PNG = "iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAIAAAD91JpzAAAAFklEQVR4nGNgYPj/n4GBgYGB4f9/BgAh+QP9ZQlIRAAAAABJRU5ErkJggg==";

test("images: a comment to the ticket's agent carries them as prompt images, and the comment shows them", async () => {
  const paseo = stubPaseo();
  const staged = await call("multica.attachment.stage", { name: "shot.png", contentType: "image/png", data: PNG }, paseo);
  assert.deepEqual([staged.contentType, staged.width, staged.height], ["image/png", 2, 2]);
  const sent = await call("multica.comment.add", { issueId: "LW-2", content: "", parentId: null, clientId: "client-image-1", files: [staged.id] }, paseo);
  const last = paseo.sends.at(-1)!;
  assert.equal(last.text, "(image attached)");
  assert.deepEqual(last.images, [{ data: PNG, mimeType: "image/png" }]);
  const threads = (await call("multica.comments", { issueId: "LW-2" }, paseo)).threads;
  const comment = threads.flatMap((thread: { root: { id: string }; replies: { id: string }[] }) => [thread.root, ...thread.replies]).find((item: { id: string }) => item.id === sent.id);
  assert.deepEqual(comment?.files?.map((file: { name: string }) => file.name), ["shot.png"]);
  // Its file comes from this host.
  const bytes = await call("multica.attachment", { attachmentId: staged.id }, paseo);
  assert.equal(Buffer.from(bytes as Uint8Array).toString("base64"), PNG);
  // The same entry again: nothing new reaches Paseo.
  await call("multica.comment.add", { issueId: "LW-2", content: "", parentId: null, clientId: "client-image-1", files: [staged.id], retry: true }, paseo);
  assert.equal(paseo.sends.filter((item) => item.messageId === "paseo-client-image-1" && item.delivered !== "duplicate").length, 1);
  // Not an image, or too large: refused before anything is kept.
  await assert.rejects(call("multica.attachment.stage", { name: "notes.txt", contentType: "image/png", data: Buffer.from("hello").toString("base64") }, paseo), /PNG, JPEG, GIF and WebP/);
});

test("images: a note on a ticket with no agent can't hold them, and says so", async () => {
  const paseo = stubPaseo();
  const created = await draft(paseo);
  const staged = await call("multica.attachment.stage", { name: "shot.png", contentType: "image/png", data: PNG }, paseo);
  await assert.rejects(call("multica.comment.add", { issueId: created.identifier, content: "With a picture", parentId: null, clientId: "note-image-1", files: [staged.id] }, paseo), /no agent, and its notes hold text only/);
});

test("images: a chat message waiting for its turn keeps its images and sends them with it", async () => {
  const paseo = stubPaseo();
  const { chat, agentId } = await startChat(paseo);
  await call("multica.chat.send", { chatId: chat.id, content: "First", clientId: "chat-img-0001" }, paseo);
  const staged = await call("multica.attachment.stage", { name: "chart.png", contentType: "image/png", data: PNG }, paseo);
  const second = await call("multica.chat.send", { chatId: chat.id, content: "And this chart?", clientId: "chat-img-0002", files: [staged.id] }, paseo);
  assert.equal(second.queued, true);
  let open = await call("multica.chat", { chatId: chat.id }, paseo);
  assert.deepEqual(open.messages.find((message: { id: string }) => message.id === second.id)?.files?.map((file: { name: string }) => file.name), ["chart.png"]);
  paseo.finishTurn(agentId, "Done.");
  await call("multica.chat", { chatId: chat.id }, paseo);
  await idle();
  const sent = paseo.sends.find((item) => item.text === "And this chart?");
  assert.deepEqual(sent?.images, [{ data: PNG, mimeType: "image/png" }]);
  open = await call("multica.chat", { chatId: chat.id }, paseo);
  assert.deepEqual(open.messages.find((message: { id: string }) => message.id === second.id)?.files?.map((file: { name: string }) => file.name), ["chart.png"]);
});

test("images: an agent whose provider can't take images says so, and its text still goes", async () => {
  const paseo = stubPaseo({ noImages: true });
  const staged = await call("multica.attachment.stage", { name: "shot.png", contentType: "image/png", data: PNG }, paseo);
  await assert.rejects(call("multica.comment.add", { issueId: "LW-2", content: "Look", parentId: null, clientId: "client-noimg-1", files: [staged.id] }, paseo), /can't take images: its Paseo provider doesn't support image prompts \(prompt\.image\)/);
  assert.equal(paseo.sends.some((item) => item.messageId === "paseo-client-noimg-1"), false);
  // Known now: the next one fails before reaching Paseo; without the images it goes.
  const before = paseo.sends.length;
  await assert.rejects(call("multica.comment.add", { issueId: "LW-2", content: "Look", parentId: null, clientId: "client-noimg-2", files: [staged.id] }, paseo), /prompt\.image/);
  assert.equal(paseo.sends.length, before);
  await call("multica.comment.add", { issueId: "LW-2", content: "Look", parentId: null, clientId: "client-noimg-3" }, paseo);
  assert.equal(paseo.sends.at(-1)?.text, "Look");
});

// Review of PR #202: an image the agent can't take, refused once its turn comes, must not hold up
// the messages after it, and comes back for Edit or Discard.
test("images: a chat image refused when its turn comes stays for Edit or Discard, and text after it goes", async () => {
  const paseo = stubPaseo({ noImages: true });
  const { chat, agentId } = await startChat(paseo);
  await call("multica.chat.send", { chatId: chat.id, content: "First", clientId: "chat-ref-0001" }, paseo);
  await call("multica.chat.send", { chatId: chat.id, content: "Second", clientId: "chat-ref-0002" }, paseo);
  const staged = await call("multica.attachment.stage", { name: "chart.png", contentType: "image/png", data: PNG }, paseo);
  const third = await call("multica.chat.send", { chatId: chat.id, content: "And this?", clientId: "chat-ref-0003", files: [staged.id] }, paseo);
  assert.equal(third.queued, true);
  assert.deepEqual(await call("multica.attachment.support", { chatId: chat.id }, paseo), { reason: null });
  paseo.finishTurn(agentId, "One.");
  await call("multica.chat", { chatId: chat.id }, paseo);
  await idle();
  paseo.finishTurn(agentId, "Two.");
  await call("multica.chat", { chatId: chat.id }, paseo);
  await idle();
  let open = await call("multica.chat", { chatId: chat.id }, paseo);
  const refused = open.messages.find((message: { id: string }) => message.id === third.id);
  assert.match(refused?.failure ?? "", /can't take images/);
  assert.equal(refused?.queued, false);
  assert.equal(open.turn, null);
  // Known now: the composer says so, and a new image fails at once; text goes.
  assert.match((await call("multica.attachment.support", { chatId: chat.id }, paseo)).reason, /prompt\.image/);
  const again = await call("multica.attachment.stage", { name: "chart.png", contentType: "image/png", data: PNG }, paseo);
  await assert.rejects(call("multica.chat.send", { chatId: chat.id, content: "Again?", clientId: "chat-ref-0004", files: [again.id] }, paseo), /can't take images/);
  const plain = await call("multica.chat.send", { chatId: chat.id, content: "Just text", clientId: "chat-ref-0005" }, paseo);
  assert.equal(plain.queued, false);
  assert.ok(paseo.sends.some((item) => item.text === "Just text"));
  // Edit hands back its text and images and takes it out of the chat.
  const edited = await call("multica.chat.unsent", { chatId: chat.id, messageId: third.id, action: "edit" }, paseo);
  assert.equal(edited.text, "And this?");
  assert.deepEqual(edited.files.map((file: { id: string }) => file.id), [staged.id]);
  open = await call("multica.chat", { chatId: chat.id }, paseo);
  assert.equal(open.messages.some((message: { id: string }) => message.id === third.id), false);
  await assert.rejects(call("multica.chat.unsent", { chatId: chat.id, messageId: third.id, action: "discard" }, paseo), /no longer waiting/);
});

test("images: the composer hears that a local ticket with no agent takes text only", async () => {
  const paseo = stubPaseo();
  const created = await draft(paseo);
  assert.match((await call("multica.attachment.support", { issueId: created.identifier }, paseo)).reason, /no agent/);
  assert.deepEqual(await call("multica.attachment.support", { issueId: "LW-2" }, paseo), { reason: null });
});

// Review of PR #202 (second round): a queued image goes when a live subscription's look sends it,
// read as the Local connection it was sent on.
test("images: a queued chat image goes on from the live subscription's look", async () => {
  const paseo = stubPaseo();
  const { chat, agentId } = await startChat(paseo);
  await call("multica.chat.send", { chatId: chat.id, content: "First", clientId: "chat-live-0001" }, paseo);
  await call("multica.chat.send", { chatId: chat.id, content: "Second", clientId: "chat-live-0002" }, paseo);
  const staged = await call("multica.attachment.stage", { name: "chart.png", contentType: "image/png", data: PNG }, paseo);
  await call("multica.chat.send", { chatId: chat.id, content: "And this?", clientId: "chat-live-0003", files: [staged.id] }, paseo);
  paseo.finishTurn(agentId, "One.");
  paseo.finishTurn(agentId, "Two.");
  // Nothing reopens the chat: only the subscription's looks move the queue.
  const abort = new AbortController();
  const running = handlers.get("multica.live")!.handler({ connection: "paseo" }, { paseo, signal: abort.signal, push: async () => {} });
  try {
    const sent = await until(() => paseo.sends.find((item) => item.text === "And this?"));
    assert.deepEqual(sent.images, [{ data: PNG, mimeType: "image/png" }]);
    const { readStore } = await import("./local-store.ts");
    assert.equal((await readStore()).chats.find((item) => item.agentId === agentId)?.pending.some((item) => item.failed), false);
  } finally {
    abort.abort();
    await running;
    await idle();
  }
});

test("images: a refused chat image's files are let go on Discard, and kept for Edit", async () => {
  const { sentFiles, readStaged } = await import("./uploads.ts");
  const { withConnection, DEFAULT_LOCAL_CONNECTION } = await import("./connection.ts");
  const local = (run: () => Promise<unknown>) => withConnection(DEFAULT_LOCAL_CONNECTION, run);
  const paseo = stubPaseo({ noImages: true });
  const { chat, agentId } = await startChat(paseo);
  await call("multica.chat.send", { chatId: chat.id, content: "First", clientId: "chat-gone-0001" }, paseo);
  await call("multica.chat.send", { chatId: chat.id, content: "Second", clientId: "chat-gone-0002" }, paseo);
  const shot = await call("multica.attachment.stage", { name: "shot.png", contentType: "image/png", data: PNG }, paseo);
  const third = await call("multica.chat.send", { chatId: chat.id, content: "This?", clientId: "chat-gone-0003", files: [shot.id] }, paseo);
  const other = await call("multica.attachment.stage", { name: "other.png", contentType: "image/png", data: PNG }, paseo);
  const fourth = await call("multica.chat.send", { chatId: chat.id, content: "And this?", clientId: "chat-gone-0004", files: [other.id] }, paseo);
  for (const reply of ["One.", "Two."]) {
    paseo.finishTurn(agentId, reply);
    await call("multica.chat", { chatId: chat.id }, paseo);
    await idle();
  }
  const open = await call("multica.chat", { chatId: chat.id }, paseo);
  assert.deepEqual(open.messages.filter((message: { failure: string | null; fromAgent: boolean }) => message.failure && !message.fromAgent).map((message: { id: string }) => message.id), [third.id, fourth.id]);
  assert.ok((await sentFiles())[third.id]);
  // Discard: neither shown with it nor kept on the host.
  await call("multica.chat.unsent", { chatId: chat.id, messageId: third.id, action: "discard" }, paseo);
  assert.equal((await sentFiles())[third.id], undefined);
  await local(() => assert.rejects(readStaged(shot.id), /no longer on this host/));
  // Edit: not shown with it either, but its image stays for the composer.
  const edited = await call("multica.chat.unsent", { chatId: chat.id, messageId: fourth.id, action: "edit" }, paseo);
  assert.deepEqual(edited.files.map((file: { id: string }) => file.id), [other.id]);
  assert.equal((await sentFiles())[fourth.id], undefined);
  await local(() => readStaged(other.id));
  // Refused at once (now known): no record is left behind for a message the outbox still holds.
  const again = await call("multica.attachment.stage", { name: "again.png", contentType: "image/png", data: PNG }, paseo);
  await assert.rejects(call("multica.chat.send", { chatId: chat.id, content: "Again?", clientId: "chat-gone-0005", files: [again.id] }, paseo), /can't take images/);
  assert.equal(Object.keys(await sentFiles()).some((id) => id.endsWith("chat-gone-0005")), false);
});
