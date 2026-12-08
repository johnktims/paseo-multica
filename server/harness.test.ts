// Runs the real RPC handlers against the dev harness's fake multica CLI and fake API server,
// so the fake stays in step with every command and route the plugin uses.
import assert from "node:assert/strict";
import { spawn, type ChildProcess } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { after, before, test } from "node:test";

const fake = resolve(import.meta.dirname, "../scripts/fake-multica");
const dir = mkdtempSync(join(tmpdir(), "fake-multica-test-"));
let server: ChildProcess;
let handlers: typeof import("./handlers.ts");

before(async () => {
  const config = join(dir, "config.json");
  process.env.FAKE_MULTICA_STATE = join(dir, "state.json");
  process.env.FAKE_MULTICA_LOG = join(dir, "calls.log");
  process.env.PASEO_MULTICA_BIN = join(fake, "multica");
  process.env.PASEO_MULTICA_CONFIG = config;
  server = spawn(process.execPath, [join(fake, "api-server.mjs"), "--config", config], { stdio: "ignore", env: process.env });
  for (let i = 0; i < 100 && !existsSync(config); i++) await new Promise((done) => setTimeout(done, 50));
  handlers = await import("./handlers.ts");
});

after(() => {
  server?.kill();
  rmSync(dir, { recursive: true, force: true });
});

test("tree has nested folders, unfiled projects and pins", async () => {
  const tree = await handlers.getTree({});
  assert.equal(tree.foldersError, null);
  assert.ok(tree.folders.some((folder) => folder.parentId !== null));
  assert.ok(tree.unfiled.length > 0);
  const pins = await handlers.getPins({});
  assert.equal(pins.projectIds.length, 1);
  const added = await handlers.setPin({ projectId: tree.unfiled[0]!.id, pinned: true });
  assert.equal(added.projectIds.length, 2);
  const removed = await handlers.setPin({ projectId: tree.unfiled[0]!.id, pinned: false });
  assert.equal(removed.projectIds.length, 1);
});

test("board covers every status", async () => {
  const issues = await handlers.getIssues({ projectIds: null });
  const categories = new Set(issues.map((issue) => issue.statusCategory));
  for (const category of ["backlog", "todo", "in_progress", "in_review", "blocked", "done", "cancelled"]) assert.ok(categories.has(category), category);
  const statuses = await handlers.listStatuses({ projectId: issues[0]!.projectId });
  assert.equal(statuses.length, 7);
  const running = issues.filter((issue) => issue.active);
  assert.deepEqual(running.map((issue) => issue.identifier).sort(), ["LUM-1", "LUM-12", "LUM-15", "LUM-6"]);
  assert.ok(new Set(running.map((issue) => issue.statusCategory)).size >= 2);
  assert.equal((await handlers.getIssue({ id: "LUM-12" })).active, true);
  assert.equal((await handlers.getIssue({ id: "LUM-3" })).active, false);
  // Queued versus running, with the agent, from GET /api/agent-task-snapshot.
  const byKey = new Map(issues.map((issue) => [issue.identifier, issue]));
  assert.deepEqual(byKey.get("LUM-15")?.activity, { state: "queued", agentId: byKey.get("LUM-15")?.activity?.agentId, agentName: "Reviewer", agentEmoji: "🔍" });
  assert.equal(byKey.get("LUM-12")?.activity?.state, "running");
  assert.equal(byKey.get("LUM-12")?.activity?.agentName, "Builder");
  // Agents with an emoji avatar show it on the card and the badge; people and plain agents don't.
  assert.equal(byKey.get("LUM-12")?.activity?.agentEmoji, "🛠️");
  assert.equal(byKey.get("LUM-12")?.assigneeEmoji, "🛠️");
  assert.equal(byKey.get("LUM-2")?.assigneeEmoji, undefined);
  assert.equal(byKey.get("LUM-3")?.activity, undefined);
  assert.deepEqual((await handlers.getIssue({ id: "LUM-15" })).activity?.state, "queued");
  assert.equal((await handlers.getIssue({ id: "LUM-6" })).activity?.agentName, "Docs Bot");
  const inbox = await handlers.getInboxList({ filter: "inbox" });
  assert.equal(inbox.find((entry) => entry.identifier === "LUM-1")?.activity?.state, "running");
});

test("the task snapshot route has every active task and each agent's latest finished one", async () => {
  const { multicaApi } = await import("./api.ts");
  const tasks = (await multicaApi("GET", "/api/agent-task-snapshot")) as { agent_id: string; issue_id: string; status: string; started_at: string | null }[];
  const active = tasks.filter((task) => ["queued", "dispatched", "running", "waiting_local_directory"].includes(task.status));
  assert.equal(active.length, 4);
  const finished = tasks.filter((task) => !active.includes(task));
  assert.equal(new Set(finished.map((task) => task.agent_id)).size, finished.length);
  assert.ok(tasks.every((task) => typeof task.issue_id === "string" && "started_at" in task));
});

test("cards carry project, labels and updated time from the list call alone", async () => {
  const issues = await handlers.getIssues({ projectIds: null });
  const card = issues.find((issue) => issue.identifier === "LUM-1")!;
  assert.equal(card.projectName, "Checkout revamp");
  assert.equal(card.projectIcon, "🛒");
  assert.ok((card.labels ?? []).length > 2);
  assert.ok(card.updatedAt && !Number.isNaN(Date.parse(card.updatedAt)));
  assert.equal(issues.find((issue) => issue.identifier === "LUM-9")?.projectIcon, null);
  assert.equal(issues.find((issue) => issue.identifier === "LUM-17")?.projectName, null);
  const created = await handlers.createIssue({ title: "Column ticket", description: "", projectId: card.projectId, status: "in_review" });
  assert.equal((await handlers.getIssue({ id: created.id })).statusCategory, "in_review");
});

test("ticket, comments, runs and agents", async () => {
  const issue = await handlers.getIssue({ id: "LUM-3" });
  assert.equal(issue.details.parent?.identifier, "LUM-1");
  assert.ok(issue.runs.length >= 2 && issue.runs.every((run) => run.status !== "running"));
  const active = await handlers.getComments({ issueId: (await handlers.getIssue({ id: "LUM-1" })).id });
  assert.ok(active.threads.some((thread) => thread.replies.length > 1));
  assert.deepEqual(active.workingAgents, ["Builder"]);
  const agents = await handlers.getAgents({});
  assert.ok(agents.some((agent) => agent.working) && agents.some((agent) => !agent.runtimeOnline));
  // The Agents screen reads the task snapshot once, not `agent tasks` per agent.
  const calls = readFileSync(process.env.FAKE_MULTICA_LOG!, "utf8");
  assert.ok(!calls.includes("agent tasks"), "agent tasks was called");
  const me = await handlers.whoami({});
  assert.equal(me.agentIds.length, 2);
  assert.equal((await handlers.getUsableAgents({})).length, 3);
});

test("mutations persist", async () => {
  const created = await handlers.createIssue({ title: "Harness ticket", description: "From the test", projectId: null });
  await handlers.addComment({ issueId: created.id, content: "First!", parentId: null });
  await handlers.setStatus({ issueId: created.id, status: "in_review" });
  const agents = await handlers.getUsableAgents({});
  const assigned = await handlers.assignIssue({ issueId: created.id, agentId: agents[0]!.id });
  assert.equal(assigned.assigneeName, agents[0]!.name);
  const labels = await handlers.listLabels({});
  await handlers.updateIssue({ issueId: created.id, change: { kind: "addLabel", labelId: labels[0]!.id } });
  await handlers.updateIssue({ issueId: created.id, change: { kind: "priority", value: "high" } });
  await handlers.updateIssue({ issueId: created.id, change: { kind: "addBlocker", issueId: "LUM-5" } });
  await handlers.updateIssue({ issueId: created.id, change: { kind: "dueDate", value: "2030-01-01" } });
  const issue = await handlers.getIssue({ id: created.id });
  assert.equal(issue.statusCategory, "in_review");
  assert.equal(issue.priority, "high");
  assert.equal(issue.details.labels.length, 1);
  assert.equal(issue.details.blockedBy[0]?.identifier, "LUM-5");
  assert.equal(issue.details.dueDate, "2030-01-01");
  const comments = await handlers.getComments({ issueId: created.id });
  assert.equal(comments.threads[0]?.root.content, "First!");
  const found = await handlers.searchIssues({ query: "Harness ticket" });
  assert.equal(found[0]?.id, created.id);
  await handlers.quickCreate({ agentId: agents[0]!.id, prompt: "Write a ticket about flaky tests", projectId: null });
});

test("inbox read, done and snooze", async () => {
  const unreadBefore = await handlers.getInboxCount({});
  const queue = await handlers.getInboxList({ filter: "inbox" });
  assert.ok(queue.length >= 3);
  const [first, second, third] = queue;
  await handlers.runInboxAction({ issueId: first!.issueId, notificationId: first!.notificationId, action: "read", until: null });
  await handlers.runInboxAction({ issueId: second!.issueId, notificationId: second!.notificationId, action: "done", until: null });
  await handlers.runInboxAction({ issueId: third!.issueId, notificationId: third!.notificationId, action: "snooze", until: "1d" });
  const remaining = await handlers.getInboxList({ filter: "inbox" });
  assert.equal(remaining.length, queue.length - 2);
  assert.ok((await handlers.getInboxCount({})).unread < unreadBefore.unread);
});

test("a row has the actor, text, ticket status and no severity", async () => {
  const list = await handlers.getInboxList({ filter: "inbox" });
  assert.equal((await handlers.getInboxCount({})).unread, list.filter((entry) => !entry.read).length);
  const builder = list.find((entry) => entry.actor.name === "Builder");
  assert.deepEqual(builder?.actor, { name: "Builder", kind: "agent", emoji: "🛠️" });
  assert.ok(list.every((entry) => entry.title.length > 0 && entry.status !== null && !("actionRequired" in entry)));
  assert.equal(list.find((entry) => entry.kind === "mentioned")?.preview, "Mentioned");
  assert.equal(list.find((entry) => entry.kind === "issue_assigned")?.preview, "Assigned to you");
  assert.equal(list.find((entry) => entry.kind === "status_changed")?.preview, "Set status to In Review");
  assert.equal(list.find((entry) => entry.kind === "task_failed")?.preview, "Run failed");
  const comment = list.find((entry) => entry.kind === "new_comment" && entry.actor.name === "Sam Okafor");
  assert.match(comment!.preview, /^Crash log: NullPointer/);
  assert.equal(comment!.identifier, "LUM-12");
  assert.equal(comment!.activity?.state, "running");
  assert.equal(list.find((entry) => entry.identifier === "LUM-3")?.activity, null);
});

test("opening the inbox costs one inbox list, one issue list, one agent list and one task snapshot", async () => {
  const { readFileSync, writeFileSync } = await import("node:fs");
  const log = process.env.FAKE_MULTICA_LOG!;
  writeFileSync(log, "");
  await handlers.getInboxList({ filter: "inbox" });
  const calls = readFileSync(log, "utf8").trim().split("\n").map((line) => line.replace(/^\S+ multica /, ""));
  const count = (prefix: string) => calls.filter((call) => call.startsWith(prefix)).length;
  assert.equal(count("inbox list"), 1);
  assert.equal(count("issue list"), 1);
  assert.equal(count("issue get"), 0);
  assert.equal(count("agent list"), 1);
  assert.equal(count("agent tasks"), 0);
  assert.equal(count("workspace member list"), 0);
});

test("inbox list shows read items and the snoozed and archived filters", async () => {
  const all = await handlers.getInboxList({ filter: "inbox" });
  assert.ok(all.some((entry) => entry.read) && all.some((entry) => !entry.read));
  assert.deepEqual(all.map((entry) => entry.at), [...all.map((entry) => entry.at)].sort().reverse());
  const archived = await handlers.getInboxList({ filter: "archived" });
  assert.ok(archived.length >= 1);
  const snoozed = await handlers.getInboxList({ filter: "snoozed" });
  assert.ok(snoozed.length >= 1);
  assert.ok(snoozed.every((entry) => entry.status !== null));
  const [target] = all.filter((entry) => !entry.read);
  const id = target!.issueId;
  const act = (action: "read" | "unread" | "done" | "unarchive" | "snooze" | "unsnooze", until: "3h" | null = null) =>
    handlers.runInboxAction({ issueId: id, notificationId: target!.notificationId, action, until });
  const has = async (filter: "inbox" | "snoozed" | "archived") => (await handlers.getInboxList({ filter })).some((entry) => entry.issueId === id);
  await act("read");
  assert.equal((await handlers.getInboxList({ filter: "inbox" })).find((entry) => entry.issueId === id)?.read, true);
  await act("unread");
  assert.equal((await handlers.getInboxList({ filter: "inbox" })).find((entry) => entry.issueId === id)?.read, false);
  await act("done");
  assert.equal(await has("archived"), true);
  await act("unarchive");
  assert.equal(await has("inbox"), true);
  await act("snooze", "3h");
  assert.equal(await has("snoozed"), true);
  await act("unsnooze");
  assert.equal(await has("inbox"), true);
});

test("watcher snapshot sees run, inbox and field changes; mutations publish topics", async () => {
  const { runMultica } = await import("./cli.ts");
  const { pollSnapshot } = await import("./watch/snapshot.ts");
  const { diffTopics } = await import("./watch/diff.ts");
  const hub = await import("./watch/hub.ts");
  const first = await pollSnapshot(runMultica, null);
  assert.equal(first.inboxCount, first.inbox.filter((item) => !item.read).length);
  assert.equal(first.active.length, 4);
  const published: string[][] = [];
  const stop = hub.listen((event) => void published.push(event.topics));
  const target = await handlers.getIssue({ id: "LUM-9" });
  await handlers.setStatus({ issueId: target.id, status: "in_review" });
  stop();
  assert.deepEqual(published, [["issues", `issue:${target.id}`]]);
  const second = await pollSnapshot(runMultica, first, first.polledAt + 10_000);
  assert.deepEqual(diffTopics(first, second), [`issue:${target.id}`, "issues"]);
  assert.equal(first.running?.length, 3);
  // Without the snapshot route the watcher asks each agent, and sees the same runs.
  const fallback = await pollSnapshot(runMultica, second, second.polledAt + 10_000, () => Promise.reject(new Error("HTTP 404")));
  assert.deepEqual(fallback.active, second.active);
  assert.deepEqual(fallback.running, second.running);
});

test("fixture inbox items map to push kinds, and the defaults pick the ones that matter", async () => {
  const { runMultica } = await import("./cli.ts");
  const { pushKind, planPushes } = await import("./watch/push.ts");
  const { DEFAULT_PUSH_KINDS } = await import("../shared/contracts.ts");
  const items = (await runMultica(["inbox", "list"])) as import("./issues.ts").RawNotification[];
  const kinds = new Set(items.map(pushKind));
  for (const kind of ["agent_comment", "member_comment", "mentioned", "task_failed"]) assert.ok(kinds.has(kind as never), kind);
  const unread = items.filter((item) => item.read === false);
  const plan = planPushes(unread, { enabled: true, kinds: DEFAULT_PUSH_KINDS });
  assert.ok(plan.kind !== "none" && plan.notifications.every((item) => DEFAULT_PUSH_KINDS.includes(pushKind(item))));
});

test("ticket activity: events, runs with the live step, transcript and stop", async () => {
  const lum1 = await handlers.getIssue({ id: "LUM-1" });
  const activity = await handlers.getTicketActivity({ issueId: lum1.id });
  assert.ok(activity.events.some((event) => event.action === "created"));
  assert.ok(activity.events.some((event) => event.text === "changed status from Todo to In Progress" && event.actorName === "Builder"));
  assert.ok(activity.events.every((event) => event.action !== "task_completed"));
  assert.deepEqual(activity.runs.map((run) => run.status), ["completed", "running"]);
  const [finished, running] = activity.runs;
  assert.equal(finished!.trigger, "Initial run");
  assert.ok((finished!.tokens ?? 0) > 0);
  assert.equal(running!.trigger, "Comment by Sam Okafor");
  assert.match(running!.latestStep ?? "", /^npm test/);
  const transcript = await handlers.getRunTranscript({ issueId: lum1.id, runId: running!.id });
  assert.deepEqual([...new Set(transcript.map((entry) => entry.kind))].sort(), ["result", "text", "tool"]);

  const lum3 = await handlers.getIssue({ id: "LUM-3" });
  assert.ok((await handlers.getTicketActivity({ issueId: lum3.id })).runs.some((run) => run.status === "failed"));
  const lum1Children = activity.children.map((child) => child.identifier);
  assert.deepEqual(lum1Children, ["LUM-3"]);

  await handlers.cancelRun({ issueId: lum1.id, runId: running!.id });
  const after = await handlers.getTicketActivity({ issueId: lum1.id });
  assert.equal(after.runs.find((run) => run.id === running!.id)?.status, "cancelled");
  await assert.rejects(handlers.cancelRun({ issueId: lum1.id, runId: running!.id }));

  const lum9 = await handlers.getIssue({ id: "LUM-9" });
  await handlers.setStatus({ issueId: lum9.id, status: "blocked" });
  const changed = await handlers.getTicketActivity({ issueId: lum9.id });
  assert.equal(changed.events.at(-1)?.text.endsWith("to Blocked"), true);
  assert.equal(changed.events.at(-1)?.actorName, "Alex Rivera");
});

test("bulk actions: mark all read, archive read, archive completed, archive all", async () => {
  const inbox = async () => handlers.getInboxList({ filter: "inbox" });
  const before = await inbox();
  assert.ok(before.some((entry) => !entry.read) && before.some((entry) => entry.read));
  await handlers.runInboxBulk({ action: "archive_completed" });
  const afterCompleted = await inbox();
  assert.ok(afterCompleted.length < before.length || before.every((entry) => entry.status?.category !== "done"));
  assert.ok(afterCompleted.every((entry) => entry.status?.category !== "done" && entry.status?.category !== "cancelled"));
  await handlers.runInboxBulk({ action: "read_all" });
  const read = await inbox();
  assert.ok(read.every((entry) => entry.read));
  assert.equal((await handlers.getInboxCount({})).unread, 0);
  await handlers.runInboxBulk({ action: "archive_read" });
  assert.deepEqual(await inbox(), []);
  assert.ok((await handlers.getInboxList({ filter: "archived" })).length >= read.length);
});
