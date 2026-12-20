// Runs the real RPC handlers against the dev harness's fake multica CLI and fake API server,
// so the fake stays in step with every command and route the plugin uses.
import assert from "node:assert/strict";
import { spawn, spawnSync, type ChildProcess } from "node:child_process";
import { createServer } from "node:http";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { after, before, test } from "node:test";

const fake = resolve(import.meta.dirname, "../scripts/fake-multica");
const fakeGh = resolve(import.meta.dirname, "../scripts/fake-gh/gh");
const dir = mkdtempSync(join(tmpdir(), "fake-multica-test-"));
let server: ChildProcess;
let handlers: typeof import("./handlers.ts");

before(async () => {
  const config = join(dir, "config.json");
  process.env.FAKE_MULTICA_ATTACHMENTS = "1";
  process.env.FAKE_MULTICA_STATE = join(dir, "state.json");
  process.env.FAKE_MULTICA_LOG = join(dir, "calls.log");
  process.env.FAKE_MULTICA_PARSED_LOG = join(dir, "parsed.log");
  process.env.PASEO_MULTICA_BIN = join(fake, "multica");
  process.env.PASEO_MULTICA_CONFIG = config;
  process.env.PASEO_GH_BIN = fakeGh;
  process.env.FAKE_GH_STATE = join(dir, "gh-state.json");
  process.env.FAKE_GH_LOG = join(dir, "gh-calls.log");
  process.env.FAKE_MULTICA_WORKDIRS = join(dir, "runs");
  // The local backend's drafts and notes (the fake agent test below), never a real Paseo home.
  process.env.PASEO_MULTICA_DATA = join(dir, "local-data");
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
  // Pinned issues come with their key and title, for the navigation's Pinned section.
  assert.deepEqual(pins.issues?.map((issue) => issue.identifier), ["LUM-3"]);
  assert.ok(pins.issues?.[0]?.title);
  const added = await handlers.setPin({ projectId: tree.unfiled[0]!.id, pinned: true });
  assert.equal(added.projectIds.length, 2);
  assert.equal(added.issues?.length, 1);
  const removed = await handlers.setPin({ projectId: tree.unfiled[0]!.id, pinned: false });
  assert.equal(removed.projectIds.length, 1);
});

test("link scope: the app URL from the config, the workspace slug and the key prefixes (issue #126)", async () => {
  const { getLinkScope } = await import("./links.ts");
  const { withConnection, DEFAULT_CONNECTION } = await import("./connection.ts");
  assert.deepEqual(await getLinkScope(), { appUrl: "https://app.multica.test", workspaceSlug: "lumen", prefixes: ["LUM"] });
  const ops = await withConnection({ ...DEFAULT_CONNECTION, id: "ops", profile: "ops" }, () => getLinkScope());
  assert.deepEqual(ops, { appUrl: "https://app.multica.test", workspaceSlug: "ops", prefixes: ["OPS"] });
  const log = readFileSync(join(dir, "calls.log"), "utf8");
  assert.match(log, /issue list --limit 100 --offset 0 --fields identifier --output json\n/);
  // A key in text is opened by searching for it, closed tickets included; one that isn't there finds nothing.
  assert.ok((await handlers.searchIssues({ query: "LUM-18", includeClosed: true, limit: 5 })).some((hit) => hit.identifier === "LUM-18"));
  assert.ok(!(await handlers.searchIssues({ query: "LUM-99", includeClosed: true, limit: 5 })).some((hit) => hit.identifier === "LUM-99"));
});

test("inbox groups unread evidence, reads each cut reply once and fails safely", async () => {
  const { sortRow } = await import("../shared/needs-me.ts");
  const log = process.env.FAKE_MULTICA_LOG!;
  const offset = existsSync(log) ? readFileSync(log, "utf8").length : 0;
  const list = () => handlers.getInboxList({ filter: "inbox" });
  const start = performance.now();
  const rows = await list();
  const first = performance.now();
  await list();
  console.log(`Inbox with two cut replies: ${Math.round(first - start)} ms first, ${Math.round(performance.now() - first)} ms cached`);
  const ticket = (key: string) => rows.find((row) => row.identifier === key)!;
  for (const key of ["LUM-20", "LUM-21"]) {
    const row = ticket(key);
    assert.equal(row.preview.length, 200);
    assert.ok(row.preview.endsWith("…") && row.end && row.end.length > 200);
    assert.deepEqual(row.otherUnread, []);
    assert.equal(readFileSync(log, "utf8").slice(offset).split(`issue comment list ${row.issueId}`).length - 1, 1);
  }
  assert.equal(sortRow(ticket("LUM-20")).reason, "Asked you");
  assert.equal(sortRow(ticket("LUM-21")).reason, null);
  assert.equal(sortRow(ticket("LUM-4")).reason, "Blocked");
  const earlier = ticket("LUM-1").otherUnread![0]!;
  assert.ok(earlier.commentId && earlier.preview.endsWith("?") && earlier.actor.kind === "agent");
  assert.equal(sortRow(ticket("LUM-1")).event.commentId, earlier.commentId);
  assert.equal(sortRow(ticket("LUM-3")).reason, "Failed");

  const path = process.env.FAKE_MULTICA_STATE!;
  const original = readFileSync(path, "utf8");
  const state = JSON.parse(original);
  const control = join(dir, "comment-control.json");
  try {
    const notification = state.notifications.find((n: { id: string }) => n.id === ticket("LUM-21").notificationId);
    const comment = state.comments.find((c: { id: string }) => c.id === notification.comment_id);
    notification.comment_id = comment.id = "retry-reply";
    writeFileSync(path, JSON.stringify(state));
    writeFileSync(control, JSON.stringify({ failCommentList: true }));
    const retry = async () => (await list()).find((row) => row.identifier === "LUM-21")!;
    assert.equal(sortRow(await retry()).reason, "Unsorted");
    rmSync(control);
    assert.equal(sortRow(await retry()).reason, null);

    for (let i = 0; i < 22; i++) state.notifications.push({ ...notification, id: `extra-${i}`, created_at: new Date(i * 1000).toISOString() });
    for (let i = 0; i < 65; i++) state.notifications.push({ ...notification, issue_id: null, comment_id: null, id: `notice-${i}`, read: true, created_at: new Date().toISOString() });
    writeFileSync(path, JSON.stringify(state));
    const capped = await list();
    assert.equal(capped.length, 60);
    assert.deepEqual(capped.filter((row) => !row.read).map((row) => row.issueId), rows.filter((row) => !row.read).map((row) => row.issueId));
    const crowded = capped.find((row) => row.identifier === "LUM-21")!;
    assert.equal(crowded.otherUnread?.length, 20);
    assert.equal(crowded.otherUnread?.[0].notificationId, "extra-21");
    assert.equal(crowded.omittedUnread, true);
    assert.equal(sortRow(crowded).reason, "Unsorted");
  } finally {
    rmSync(control, { force: true });
    writeFileSync(path, original);
  }
});

test("inbox reads through resolved threads once, including a missing cut reply on the same ticket", async () => {
  const { runMultica } = await import("./cli.ts");
  const { sortRow } = await import("../shared/needs-me.ts");
  const path = process.env.FAKE_MULTICA_STATE!;
  const original = readFileSync(path, "utf8");
  const log = process.env.FAKE_MULTICA_LOG!;
  try {
    const state = JSON.parse(original);
    const question = state.notifications.find((row: { summary: string }) => row.summary?.endsWith("…"));
    const id = question.issue_id;
    const at = (seconds: number) => new Date(Date.parse(question.created_at) + seconds * 1000).toISOString();
    const reply = state.comments.find((row: { id: string }) => row.id === question.comment_id);
    question.comment_id = "middle";
    const content = "Should we enable this for every region?";
    state.comments.push(
      { ...reply, id: "root", content: "Rollout", created_at: at(-60), resolved_at: at(20) },
      { ...reply, id: "middle", parent_id: "root", content, created_at: at(-1) },
      { ...reply, id: "conclusion", parent_id: "root", content: "Yes.", created_at: at(20) },
    );
    state.notifications.push({ ...question, id: "missing", comment_id: "deleted", created_at: at(-30) });
    writeFileSync(path, JSON.stringify(state));
    const command = ["issue", "comment", "list", id];
    const folded = await runMultica(command) as { id: string }[];
    assert.deepEqual(folded.filter((row) => ["root", "middle", "conclusion"].includes(row.id)).map((row) => row.id), ["root", "conclusion"]);
    const offset = readFileSync(log, "utf8").length;
    for (let i = 0; i < 2; i++) {
      const rows = await handlers.getInboxList({ filter: "inbox" });
      const row = rows.find((item) => item.issueId === id)!;
      assert.equal(row.end, content);
      assert.equal(sortRow(row).reason, "Asked you");
      assert.equal(row.otherUnread![0].end, undefined);
    }
    const calls = readFileSync(log, "utf8").slice(offset).split("\n").map((line) => line.split(" multica ")[1]).filter((line) => line?.startsWith(command.join(" ")));
    assert.deepEqual(calls, [`issue comment list ${id} --since ${at(-35)} --output json`]);
  } finally {
    writeFileSync(path, original);
  }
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

test("the task snapshot route has every active task and each agent's latest finished one, chat turns too", async () => {
  const { multicaApi } = await import("./api.ts");
  const tasks = (await multicaApi("GET", "/api/agent-task-snapshot")) as { agent_id: string; issue_id: string | null; chat_session_id?: string; status: string; started_at: string | null }[];
  const active = tasks.filter((task) => ["queued", "dispatched", "running", "waiting_local_directory"].includes(task.status));
  // Four ticket runs and Docs Bot's chat reply in flight (issue #128: the watcher reads chats on a turn's change).
  assert.equal(active.filter((task) => task.issue_id).length, 4);
  // Multica's chat turns: kind "chat", issue_id "" (issue #157).
  assert.equal(active.filter((task) => task.chat_session_id && task.issue_id === "" && (task as { kind?: string }).kind === "chat").length, 1);
  const finished = tasks.filter((task) => !active.includes(task));
  assert.equal(new Set(finished.map((task) => task.agent_id)).size, finished.length);
  assert.ok(tasks.every((task) => (typeof task.issue_id === "string" || task.chat_session_id) && "started_at" in task));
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

test("status names come from the workspace's statuses: Multica sends status_name empty for built-in ones (issue #153)", async () => {
  const { runMultica } = await import("./cli.ts");
  // The fake answers as the real server does.
  const raw = (await runMultica(["issue", "get", "LUM-3"])) as { status: string; status_name: string };
  assert.deepEqual([raw.status, raw.status_name], ["in_review", ""]);
  const catalog = new Map(((await runMultica(["issue-status", "list"])) as { key: string; name: string }[]).map((status) => [status.key, status.name]));
  // Board cards, the ticket, search hits, inbox rows and sub-issues all read the picker's names.
  const cards = await handlers.getIssues({ projectIds: null });
  for (const card of cards) assert.equal(card.statusName, catalog.get(card.statusKey!), card.identifier);
  assert.equal(cards.find((card) => card.identifier === "LUM-3")?.statusName, "In Review");
  assert.equal((await handlers.getIssue({ id: "LUM-3" })).statusName, "In Review");
  const hits = await handlers.searchIssues({ query: "NullPointer", includeClosed: false, limit: 10 });
  assert.equal(hits[0]?.statusName, "Todo");
  for (const row of await handlers.getInboxList({ filter: "inbox" })) assert.equal(row.status?.name, catalog.get(row.status?.category ?? ""), row.identifier);
  const parent = await handlers.getTicketActivity({ issueId: "LUM-1" });
  assert.equal(parent.children.find((child) => child.identifier === "LUM-3")?.statusName, "In Review");
  // A status set through the plugin reads the same.
  const created = await handlers.createIssue({ title: "Status name ticket", description: "", projectId: null, status: "todo" });
  assert.equal((await handlers.getIssue({ id: created.id })).statusName, "Todo");
  await handlers.setStatus({ issueId: created.id, status: "in_progress" });
  assert.equal((await handlers.getIssue({ id: created.id })).statusName, "In Progress");
  // The fake's other fields as the real server sends them: runs without trigger_summary (the summary
  // comes from the attribution), an assignment as {to_id, to_type} with the actor's name, and a
  // comment notification carrying its comment's id.
  const lum1 = await handlers.getIssue({ id: "LUM-1" });
  assert.ok(lum1.runs.length > 0 && lum1.runs.every((run) => run.summary && !/_/.test(run.summary)), JSON.stringify(lum1.runs.map((run) => run.summary)));
  assert.ok(parent.events.some((event) => event.text === "assigned to Builder" && event.actorName === "Alex Rivera"), JSON.stringify(parent.events.map((event) => event.text)));
  const inbox = await handlers.getInboxList({ filter: "inbox" });
  assert.ok(inbox.some((row) => row.kind === "new_comment" && row.commentId), "a comment row carries its comment id");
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
  const withFields = await handlers.createIssue({ title: "Fields ticket", description: "", projectId: null, assigneeId: (await handlers.getUsableAgents({}))[0]!.id, priority: "high" });
  const fielded = await handlers.getIssue({ id: withFields.id });
  assert.equal(fielded.priority, "high");
  assert.ok(fielded.assigneeName);
  const created = await handlers.createIssue({ title: "Harness ticket", description: "From the test", projectId: null });
  // Multica refuses a second open ticket with the same title (case and spacing aside); said plainly.
  await assert.rejects(handlers.createIssue({ title: "  harness   TICKET ", description: "", projectId: null }), (error: Error) => {
    assert.match(error.message, /^LUM-\d+ already has this title and is still open \(todo\)\. Change the title to create another\.$/);
    return true;
  });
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
  await handlers.updateIssue({ issueId: created.id, change: { kind: "title", value: "Harness ticket, renamed" } });
  await handlers.updateIssue({ issueId: created.id, change: { kind: "description", value: "--not a flag\nsecond line" } });
  const issue = await handlers.getIssue({ id: created.id });
  assert.equal(issue.title, "Harness ticket, renamed");
  assert.equal(issue.description, "--not a flag\nsecond line");
  assert.equal(issue.statusCategory, "in_review");
  assert.equal(issue.priority, "high");
  assert.equal(issue.details.labels.length, 1);
  assert.equal(issue.details.blockedBy[0]?.identifier, "LUM-5");
  assert.equal(issue.details.dueDate, "2030-01-01");
  const comments = await handlers.getComments({ issueId: created.id });
  assert.equal(comments.threads[0]?.root.content, "First!");
  const found = await handlers.searchIssues({ query: "Harness ticket, renamed" });
  assert.equal(found[0]?.id, created.id);
  await handlers.quickCreate({ agentId: agents[0]!.id, prompt: "Write a ticket about flaky tests", projectId: null });
});

test("search: comments, ticket keys, closed tickets, limits and names", async () => {
  // A word only in a comment: matched there, with the comment's text around it.
  const inComment = await handlers.searchIssues({ query: "NullPointer", includeClosed: false, limit: 10 });
  assert.deepEqual(inComment.map((hit) => hit.identifier), ["LUM-12"]);
  assert.equal(inComment[0]!.matchSource, "comment");
  assert.match(inComment[0]!.snippet ?? "", /NullPointer/);
  // Names come with the hit: project, assignee, status and when it last changed.
  assert.equal(inComment[0]!.projectName, "iOS app");
  assert.equal(inComment[0]!.assigneeName, "Builder");
  assert.equal(inComment[0]!.statusCategory, "todo");
  assert.equal(inComment[0]!.number, 12);
  assert.ok(inComment[0]!.updatedAt);
  // A key matches that ticket's number and ranks first; a done one only with closed tickets on.
  assert.deepEqual(await handlers.searchIssues({ query: "LUM-8", includeClosed: false }), []);
  const closed = await handlers.searchIssues({ query: "LUM-8", includeClosed: true });
  assert.equal(closed[0]?.identifier, "LUM-8");
  assert.equal(closed[0]?.statusCategory, "done");
  // Title hits carry no snippet; the limit caps the list.
  const titles = await handlers.searchIssues({ query: "the", limit: 3 });
  assert.equal(titles.length, 3);
  const title = (await handlers.searchIssues({ query: "latency chart" }))[0]!;
  assert.equal(title.matchSource, "title");
  assert.equal(title.snippet, null);
  // Without includeClosed (older clients, the parent and blocker pickers) closed tickets are in.
  assert.ok((await handlers.searchIssues({ query: "glossary" })).some((hit) => hit.identifier === "LUM-18"));
  const log = readFileSync(join(dir, "calls.log"), "utf8");
  assert.match(log, /issue search --limit 10 --output json -- NullPointer\n/);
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
  assert.deepEqual(builder?.actor, { name: "Builder", kind: "agent", emoji: "🛠️", id: "b1000000-0000-4000-8000-000000000001" });
  // Issue #138: each row has its project (from the CLI's issue_project_id), null outside one.
  assert.ok(list.some((entry) => entry.project?.name === "Checkout revamp"));
  assert.equal(list.find((entry) => entry.identifier === "LUM-17")?.project, null);
  // Every filter group is in the fixtures.
  for (const kind of ["new_comment", "mentioned", "issue_assigned", "review_requested", "status_changed", "task_failed", "agent_blocked", "quick_create_done"]) assert.ok(list.some((entry) => entry.kind === kind), kind);
  assert.ok(list.every((entry) => entry.title.length > 0 && (entry.status !== null || entry.issueId.startsWith("notice-")) && !("actionRequired" in entry)));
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

test("opening the inbox costs one inbox list; the tickets and names come from the server's copy (issue #128)", async () => {
  const { readFileSync, writeFileSync } = await import("node:fs");
  const log = process.env.FAKE_MULTICA_LOG!;
  const open = async () => {
    writeFileSync(log, "");
    await handlers.getInboxList({ filter: "inbox" });
    const calls = readFileSync(log, "utf8").trim().split("\n").map((line) => line.replace(/^\S+ (multica|api) /, ""));
    return (prefix: string) => calls.filter((call) => call.startsWith(prefix)).length;
  };
  const first = await open();
  assert.equal(first("inbox list"), 1);
  assert.equal(first("issue list"), 0, "no CLI listing: GET /api/issues");
  assert.ok(first("GET /api/issues?") <= 1);
  assert.equal(first("issue get"), 0);
  assert.equal(first("agent tasks"), 0);
  const again = await open();
  assert.equal(again("inbox list"), 1);
  assert.equal(again("GET /api/issues"), 0);
  assert.equal(again("agent list"), 0);
  assert.equal(again("workspace member list"), 0);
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
  // A ticket's row (a notification on no ticket can't be snoozed; issue #157 tests it on its own).
  const [target] = all.filter((entry) => !entry.read && !entry.issueId.startsWith("notice-"));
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
  // Like Multica, --snoozed lists tickets without a notification's time or actor: two or more of them
  // still sort, each with its snooze time and when it comes back.
  const both = await handlers.getInboxList({ filter: "snoozed" });
  assert.ok(both.length >= 2);
  for (const entry of both) {
    assert.ok(entry.at && !Number.isNaN(Date.parse(entry.at)), `at ${entry.at}`);
    assert.ok(entry.snoozedUntil && Date.parse(entry.snoozedUntil) > Date.now(), `snoozedUntil ${entry.snoozedUntil}`);
    assert.equal(entry.actor.name, "You");
  }
  assert.deepEqual(both.map((entry) => entry.at), [...both.map((entry) => entry.at)].sort().reverse());
  await act("unsnooze");
  assert.equal(await has("inbox"), true);
  // Issue #151: a time worked out on the device wins over the preset, and comes back as that time; a
  // time in the past or more than a year away is refused, as the real CLI does.
  const at = new Date(Date.now() + 26 * 3_600_000);
  at.setUTCSeconds(0, 0);
  await handlers.runInboxAction({ issueId: id, notificationId: target!.notificationId, action: "snooze", until: "1d", at: at.toISOString() });
  assert.equal((await handlers.getInboxList({ filter: "snoozed" })).find((entry) => entry.issueId === id)?.snoozedUntil, at.toISOString());
  await act("unsnooze");
  await assert.rejects(handlers.runInboxAction({ issueId: id, notificationId: target!.notificationId, action: "snooze", until: "1h", at: new Date(Date.now() - 60_000).toISOString() }), /in the future/);
  await assert.rejects(handlers.runInboxAction({ issueId: id, notificationId: target!.notificationId, action: "snooze", until: "1w", at: new Date(Date.now() + 400 * 86_400_000).toISOString() }), /within a year/);
  assert.equal(await has("inbox"), true);
});

// Issue #157: a notification on no ticket (Multica's "Quick create failed", issue_id null) is a row of
// its own that reads and archives by its own id and can't be snoozed; chat turns and Quick Creates on
// the Agents page say what they are.
test("a notification on no ticket is a row; chat turns and Quick Creates are named on the Agents page", async () => {
  const inbox = await handlers.getInboxList({ filter: "inbox" });
  const notice = inbox.find((entry) => entry.kind === "quick_create_failed");
  assert.ok(notice, "the Quick create failed notification is in the inbox");
  assert.match(notice!.issueId, /^notice-/);
  assert.equal(notice!.title, "Quick create failed");
  assert.equal(notice!.identifier, "");
  assert.equal(notice!.status, null);
  assert.equal(notice!.read, false);
  assert.match(notice!.preview, /token budget/);
  assert.equal(notice!.actor.name, "Sam's Helper");
  const act = (action: "read" | "unread" | "done" | "unarchive" | "snooze") => handlers.runInboxAction({ issueId: notice!.issueId, notificationId: notice!.notificationId, action, until: action === "snooze" ? "1h" : null });
  const row = async (filter: "inbox" | "archived") => (await handlers.getInboxList({ filter })).find((entry) => entry.issueId === notice!.issueId);
  const before = (await handlers.getInboxList({ filter: "inbox" })).filter((entry) => entry.read).length;
  await act("read");
  assert.equal((await row("inbox"))?.read, true);
  // Only that notification: no other row was read with it.
  assert.equal((await handlers.getInboxList({ filter: "inbox" })).filter((entry) => entry.read).length, before + 1);
  await act("unread");
  assert.equal((await row("inbox"))?.read, false);
  await assert.rejects(act("snooze"), /on a ticket can be snoozed/);
  await act("done");
  assert.ok(await row("archived"));
  assert.equal(await row("inbox"), undefined);
  await act("unarchive");
  assert.ok(await row("inbox"));
  const calls = readFileSync(process.env.FAKE_MULTICA_LOG!, "utf8");
  assert.ok(calls.includes(`inbox read ${notice!.notificationId}`), "read by the notification's id");

  const agents = await handlers.getAgents({});
  const docs = agents.find((agent) => agent.name === "Docs Bot");
  const chatRun = docs?.activeRuns.find((run) => run.chat);
  assert.ok(chatRun, "Docs Bot's chat reply is a chat run");
  assert.equal(chatRun!.issueId, null);
  assert.equal(chatRun!.chat?.title, "Changelog wording for the next release");
  const helper = agents.find((agent) => agent.name === "Sam's Helper");
  assert.equal(helper?.lastRun?.quickCreate, true);
  assert.equal(helper?.lastRun?.issueId, null);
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
  const { connectionKey, DEFAULT_CONNECTION } = await import("./connection.ts");
  const stop = hub.listen(connectionKey(DEFAULT_CONNECTION), (event) => void published.push(event.topics));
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
  const plan = planPushes(unread, { onlyNeedsMe: true, enabled: true, kinds: DEFAULT_PUSH_KINDS });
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
  // As on a real server: cancelling a run that already ended answers with it unchanged.
  await handlers.cancelRun({ issueId: lum1.id, runId: running!.id });
  assert.equal((await handlers.getTicketActivity({ issueId: lum1.id })).runs.find((run) => run.id === running!.id)?.status, "cancelled");

  const lum9 = await handlers.getIssue({ id: "LUM-9" });
  await handlers.setStatus({ issueId: lum9.id, status: "blocked" });
  const changed = await handlers.getTicketActivity({ issueId: lum9.id });
  assert.equal(changed.events.at(-1)?.text.endsWith("to Blocked"), true);
  assert.equal(changed.events.at(-1)?.actorName, "Alex Rivera");
});

test("a bulk action over some rows reads or archives those tickets only, in one call (issue #138)", async () => {
  const inbox = async () => handlers.getInboxList({ filter: "inbox" });
  const before = await inbox();
  const unread = before.filter((entry) => !entry.read).slice(0, 2);
  assert.equal(unread.length, 2);
  const rows = (list: typeof before) => list.map((entry) => ({ issueId: entry.issueId, notificationId: entry.notificationId }));
  await handlers.runInboxBulkRows({ action: "read", rows: rows(unread) });
  const read = await inbox();
  for (const entry of before) assert.equal(read.find((other) => other.issueId === entry.issueId)?.read, entry.read || unread.some((other) => other.issueId === entry.issueId), entry.identifier);
  const [gone] = read;
  await handlers.runInboxBulkRows({ action: "archive", rows: rows([gone!]) });
  const left = await inbox();
  assert.deepEqual(left.map((entry) => entry.identifier), read.slice(1).map((entry) => entry.identifier));
  assert.ok((await handlers.getInboxList({ filter: "archived" })).some((entry) => entry.issueId === gone!.issueId));
});

test("inbox filter options: the workspace's labels (one on no ticket), projects, statuses, people, agents and me (issue #138)", async () => {
  const catalog = await handlers.getInboxFilterOptions({});
  assert.ok(catalog.labels.some((label) => label.name === "security" && label.color.startsWith("#")));
  assert.ok(catalog.projects.some((project) => project.name === "Checkout revamp"));
  assert.ok(catalog.statuses.some((status) => status.category === "in_progress"));
  assert.ok(catalog.actors.some((actor) => actor.kind === "agent" && actor.name === "Builder"));
  assert.ok(catalog.actors.some((actor) => actor.kind === "member"));
  assert.equal(catalog.me?.kind, "member");
  // "Me" is a member id the rows' assignees use.
  const rows = await handlers.getInboxList({ filter: "inbox" });
  assert.ok(rows.some((entry) => entry.assignee?.kind === "member" && entry.assignee.id === catalog.me?.id));
  assert.ok(rows.some((entry) => entry.labels?.length && entry.priority && entry.dueDate));
});

test("a scoped bulk action reads the picked notifications by id, never the whole inbox (issue #138)", async () => {
  const rows = (await handlers.getInboxList({ filter: "inbox" })).filter((entry) => !entry.read).slice(0, 1);
  assert.equal(rows.length, 1);
  const mark = readFileSync(join(dir, "calls.log"), "utf8").length;
  await handlers.runInboxBulkRows({ action: "read", rows: rows.map((entry) => ({ issueId: entry.issueId, notificationId: entry.notificationId })) });
  const calls = readFileSync(join(dir, "calls.log"), "utf8").slice(mark);
  assert.match(calls, new RegExp(`inbox read ${rows[0]!.notificationId}`));
  assert.doesNotMatch(calls, /--all|mark-all/);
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

// ---- Pull requests, against the fake gh (scripts/fake-gh) ----

const CHECKOUT = "lumen-demo/checkout-web";

async function prs() {
  return {
    review: await import("./pr-review.ts"),
    list: await import("./pr-list.ts"),
    tickets: await import("./prs.ts"),
    diff: await import("../shared/pr-diff.ts"),
    rules: await import("../shared/pr-rules.ts"),
  };
}

async function ghCalls(): Promise<string[][]> {
  const { readFileSync } = await import("node:fs");
  return readFileSync(process.env.FAKE_GH_LOG!, "utf8").trim().split("\n").filter(Boolean).map((line) => JSON.parse(line.slice(line.indexOf(" ") + 1)) as string[]);
}

test("PR page: metadata, threads (resolved, outdated, left side), checks, merge facts in one query plus the diff", async () => {
  const { review, diff, rules } = await prs();
  const before = (await ghCalls().catch(() => [])).length;
  const page = await review.getPrPage({ repo: CHECKOUT, number: 101 });
  const calls = (await ghCalls()).slice(before);
  assert.deepEqual(calls.map((args) => args.slice(0, 2).join(" ")).sort(), ["api graphql", "pr diff"]);
  assert.equal(page.pr.state, "OPEN");
  assert.equal(page.pr.mergeStateStatus, "BEHIND");
  assert.equal(page.pr.reviewDecision, "REVIEW_REQUIRED");
  assert.deepEqual(page.repo.mergeMethods, ["squash", "rebase"]);
  assert.equal(page.viewer.permission, "ADMIN");
  assert.equal(page.viewer.isAuthor, false);
  assert.equal(page.files.length, 5);
  assert.equal(page.files.find((f) => f.path === "src/payments/retry.test.ts")?.status, "added");
  assert.equal(page.threads.length, 5);
  assert.equal(page.threads.filter((t) => t.isResolved).length, 1);
  assert.equal(page.threads.filter((t) => t.isOutdated).length, 1);
  // GitHub gives single-line threads their own line as the start; the page reports no range.
  assert.ok(page.threads.every((t) => t.startLine === null || t.startLine < t.line!));
  const retry = page.files.find((f) => f.path === "src/payments/retry.ts")!;
  const placed = diff.placeThreads(retry, page.threads);
  assert.equal(placed.detached.length, 1, "the outdated thread sits above the file");
  assert.equal(placed.inline.size, 1);
  const client = page.files.find((f) => f.path === "src/payments/client.ts")!;
  const left = diff.placeThreads(client, page.threads);
  assert.ok([...left.inline.keys()].some((key) => key.startsWith("LEFT:")), "a thread on a deleted line");
  assert.deepEqual(
    page.checks.map((c) => c.result),
    ["passed", "failed", "passed", "pending", "skipped"],
  );
  assert.deepEqual(rules.failedRunIds(page.checks), [9001]);
  const verdicts = rules.availability(page);
  assert.equal(verdicts.approve.ok, true);
  assert.equal(verdicts.merge.ok, false);
  assert.match(verdicts.merge.reason!, /behind/);
  assert.equal(verdicts.update_branch.ok, true);
  assert.equal(verdicts.admin_merge.ok, true);
  assert.equal(verdicts.rerun_failed.ok, true);
});

test("PR file lines and editor options", async () => {
  const { review } = await prs();
  const page = await review.getPrPage({ repo: CHECKOUT, number: 101 });
  const lines = await review.getFileLines({ repo: CHECKOUT, sha: page.pr.headSha, path: "src/payments/client.ts", start: 1, end: 3 });
  assert.deepEqual(lines, { start: 1, lines: ["export interface ChargeRequest {", "  amountCents: number;", "  cardToken: string;"] });
  await assert.rejects(review.getFileLines({ repo: "not a repo", sha: page.pr.headSha, path: "a", start: 1, end: 2 }), /Not a repo/);
  const options = await review.getPrOptions({ repo: CHECKOUT });
  assert.ok(options.users.some((u) => u.login === "riley-qa"));
  assert.ok(options.labels.some((l) => l.name === "payments"));
});

test("PR review: comment now, queue a pending review, reply, resolve, submit, dismiss", async () => {
  const { review } = await prs();
  const target = { repo: CHECKOUT, number: 101 };
  const run = (op: Parameters<typeof review.runPrOp>[0]["op"]) => review.runPrOp({ ...target, op });
  const H = (await review.getPrPage(target)).pr.headSha;
  await run({ kind: "comment", body: "Top-level note." });
  await run({ kind: "line_comment", headSha: H, path: "src/payments/retry.ts", side: "RIGHT", line: 10, startLine: null, body: "Now.", pending: false });
  // A range on the same hunk, queued in a pending review.
  const first = await review.previewPrOp({ ...target, op: { kind: "line_comment", headSha: H, path: "src/payments/retry.ts", side: "RIGHT", line: 14, startLine: 13, body: "Queue me", pending: true } });
  assert.match(first.commands[0], /^gh api graphql -f 'query=mutation StartReview/);
  await run({ kind: "line_comment", headSha: H, path: "src/payments/retry.ts", side: "RIGHT", line: 14, startLine: 13, body: "Queue me", pending: true });
  await run({ kind: "line_comment", headSha: H, path: "src/payments/client.ts", side: "LEFT", line: 17, startLine: null, body: "Queue a deleted line", pending: true });
  await assert.rejects(run({ kind: "line_comment", headSha: H, path: "src/payments/retry.ts", side: "RIGHT", line: 400, startLine: null, body: "Off the diff", pending: true }), /part of the diff/);
  let page = await review.getPrPage(target);
  assert.equal(page.pendingReview?.comments, 2);
  assert.equal(page.threads.filter((t) => t.comments.some((c) => c.pending)).length, 2);
  const open = page.threads.find((t) => !t.isResolved && !t.isOutdated && t.comments[0].author === "morgan-ops")!;
  await run({ kind: "reply", threadId: open.id, body: "Thanks, a cap isn't needed." });
  await run({ kind: "resolve", threadId: open.id, resolved: true });
  page = await review.getPrPage(target);
  assert.equal(page.threads.find((t) => t.id === open.id)?.isResolved, true);
  await run({ kind: "resolve", threadId: open.id, resolved: false });
  // Approving with a pending review submits it, queued comments included.
  const submit = await review.previewPrOp({ ...target, op: { kind: "review", headSha: H, event: "APPROVE", body: "Ship it." } });
  assert.match(submit.commands[0], /mutation SubmitReview/);
  await run({ kind: "review", headSha: H, event: "APPROVE", body: "Ship it." });
  page = await review.getPrPage(target);
  assert.equal(page.pendingReview, null);
  assert.equal(page.pr.reviewDecision, "APPROVED");
  assert.ok(page.threads.every((t) => t.comments.every((c) => !c.pending)));
  const riley = page.latestReviews.find((r) => r.author === "riley-qa")!;
  await run({ kind: "dismiss", reviewId: riley.id, message: "Retest after the rebase." });
  page = await review.getPrPage(target);
  assert.equal(page.pr.reviewDecision, "REVIEW_REQUIRED");
  // Discarding a pending review drops its comments.
  await run({ kind: "line_comment", headSha: H, path: "docs/payments.md", side: "RIGHT", line: 7, startLine: null, body: "Draft", pending: true });
  await run({ kind: "discard_review" });
  page = await review.getPrPage(target);
  assert.equal(page.pendingReview, null);
  assert.ok(!page.threads.some((t) => t.comments.some((c) => c.body === "Draft")));
});

test("PR actions: update branch, re-run failed jobs, auto-merge, edit, draft, close, reopen", async () => {
  const { review, rules } = await prs();
  const target = { repo: CHECKOUT, number: 101 };
  const run = (op: Parameters<typeof review.runPrOp>[0]["op"], t = target) => review.runPrOp({ ...t, op });
  const before = await review.getPrPage(target);
  assert.deepEqual((await review.previewPrOp({ ...target, op: { kind: "update_branch", rebase: true } })).commands, [`gh pr update-branch 101 --repo ${CHECKOUT} --rebase`]);
  await run({ kind: "update_branch", rebase: true });
  let page = await review.getPrPage(target);
  assert.notEqual(page.pr.headSha, before.pr.headSha, "a new head commit");
  assert.equal(rules.availability(page).update_branch.ok, false);
  assert.deepEqual((await review.previewPrOp({ ...target, op: { kind: "rerun_failed" } })).commands, [`gh run rerun 9001 --failed --repo ${CHECKOUT}`]);
  await run({ kind: "rerun_failed" });
  page = await review.getPrPage(target);
  assert.equal(page.checks.filter((c) => c.result === "failed").length, 0);
  await run({ kind: "merge", headSha: page.pr.headSha, method: "squash", mode: "auto", deleteBranch: false });
  page = await review.getPrPage(target);
  assert.equal(page.pr.autoMergeMethod, "squash");
  await run({ kind: "auto_off" });
  await run({
    kind: "edit", title: "Retry card payments once on timeout", body: null,
    addAssignees: ["casey-dev"], removeAssignees: ["lumen-builder"], addReviewers: ["morgan-ops"], removeReviewers: [], addLabels: ["needs-tests"], removeLabels: [],
  });
  page = await review.getPrPage(target);
  assert.equal(page.pr.title, "Retry card payments once on timeout");
  assert.deepEqual(page.pr.assignees, ["casey-dev"]);
  assert.ok(page.pr.reviewRequests.includes("morgan-ops"));
  assert.deepEqual(page.pr.labels.map((l) => l.name), ["payments", "needs-tests"]);
  await run({ kind: "to_draft" });
  assert.equal((await review.getPrPage(target)).pr.isDraft, true);
  await run({ kind: "ready" });
  await run({ kind: "close", deleteBranch: false, comment: "Superseded for a moment." });
  page = await review.getPrPage(target);
  assert.equal(page.pr.state, "CLOSED");
  assert.equal(rules.availability(page).reopen.ok, true);
  await run({ kind: "reopen" });
  assert.equal((await review.getPrPage(target)).pr.state, "OPEN");
});

test("PR head guard: a push between the preview and the run stops merge, approve and line comments", async () => {
  const { review } = await prs();
  // @ts-expect-error the fake is untyped JavaScript
  const store: { mutate(change: (state: { prs: { repo: string; number: number; revision: number }[] }) => void): void } = await import("../scripts/fake-gh/store.mjs");
  // The agent pushes another commit while the user is looking.
  const push = (repo: string, number: number) =>
    store.mutate((state) => {
      state.prs.find((p) => p.repo === repo && p.number === number)!.revision += 1;
    });
  const own = { repo: "lumen-demo/status-page", number: 7 };
  const seen = await review.getPrPage(own);
  const merge = { kind: "merge" as const, headSha: seen.pr.headSha, method: "merge" as const, mode: "now" as const, deleteBranch: false };
  const preview = await review.previewPrOp({ ...own, op: merge });
  assert.match(preview.commands[0]!, new RegExp(`--match-head-commit ${seen.pr.headSha}$`));
  push(own.repo, own.number);
  const before = (await ghCalls()).length;
  await assert.rejects(review.runPrOp({ ...own, op: merge }), /The branch changed since you loaded it/);
  const other = { repo: "lumen-demo/mobile-app", number: 31 };
  const looked = await review.getPrPage(other);
  push(other.repo, other.number);
  await assert.rejects(review.runPrOp({ ...other, op: { kind: "review", headSha: looked.pr.headSha, event: "APPROVE", body: "" } }), /The branch changed since you loaded it/);
  const file = looked.files[0]!;
  const line = file.hunks[0]!.lines.find((l) => l.new !== null)!.new!;
  await assert.rejects(
    review.runPrOp({ ...other, op: { kind: "line_comment", headSha: looked.pr.headSha, path: file.path, side: "RIGHT", line, startLine: null, body: "x", pending: false } }),
    /The branch changed since you loaded it/,
  );
  const writes = (await ghCalls()).slice(before).filter((call) => !call.join(" ").includes("query PrPage") && !(call[0] === "pr" && call[1] === "diff"));
  assert.deepEqual(writes, [], "only reads ran");
  assert.equal((await review.getPrPage(own)).pr.state, "OPEN");
  assert.equal((await review.getPrPage(other)).latestReviews.length, looked.latestReviews.length);
  // With the new head, the same merge goes through.
  const fresh = await review.getPrPage(own);
  assert.deepEqual((await review.previewPrOp({ ...own, op: { ...merge, headSha: fresh.pr.headSha } })).commands, [`gh pr merge 7 --repo lumen-demo/status-page --merge --match-head-commit ${fresh.pr.headSha}`]);
});

test("PR merge: blocked with a reason on conflicts, admin merge, normal merge with delete branch", async () => {
  const { review, rules } = await prs();
  const conflict = { repo: "lumen-demo/mobile-app", number: 31 };
  const page = await review.getPrPage(conflict);
  const verdicts = rules.availability(page);
  assert.match(verdicts.merge.reason!, /conflicts/);
  assert.match(verdicts.admin_merge.reason!, /conflicts/);
  assert.match(verdicts.update_branch.reason!, /conflicts/);
  await assert.rejects(review.runPrOp({ ...conflict, op: { kind: "merge", headSha: page.pr.headSha, method: "squash", mode: "now", deleteBranch: false } }), /conflicts/);
  // The viewer's own approved PR: it can't be approved again, and it merges cleanly.
  const own = { repo: "lumen-demo/status-page", number: 7 };
  const ownPage = await review.getPrPage(own);
  assert.match(rules.availability(ownPage).approve.reason!, /your own/);
  assert.equal(rules.availability(ownPage).merge.ok, true);
  assert.equal(rules.availability(ownPage).admin_merge.ok, false);
  const preview = await review.previewPrOp({ ...own, op: { kind: "merge", headSha: ownPage.pr.headSha, method: "merge", mode: "now", deleteBranch: true } });
  assert.deepEqual(preview.commands, [`gh pr merge 7 --repo lumen-demo/status-page --merge --delete-branch --match-head-commit ${ownPage.pr.headSha}`]);
  await review.runPrOp({ ...own, op: { kind: "merge", headSha: ownPage.pr.headSha, method: "merge", mode: "now", deleteBranch: true } });
  assert.equal((await review.getPrPage(own)).pr.state, "MERGED");
  // Admin merge bypasses the missing approvals on #101.
  const head101 = (await review.getPrPage({ repo: CHECKOUT, number: 101 })).pr.headSha;
  await review.runPrOp({ repo: CHECKOUT, number: 101, op: { kind: "merge", headSha: head101, method: "rebase", mode: "admin", deleteBranch: false } });
  assert.equal((await review.getPrPage({ repo: CHECKOUT, number: 101 })).pr.state, "MERGED");
});

test("Pull requests list: open PRs linked to tickets, one batched GitHub query", async () => {
  const { list, rules } = await prs();
  const before = (await ghCalls()).length;
  const result = await list.getPrList({ refresh: true });
  const calls = (await ghCalls()).slice(before);
  assert.equal(calls.length, 1, "one gh call for every PR");
  assert.deepEqual(result.errors, []);
  // #101 and #7 were merged by the tests above; the draft and the conflicting one stay.
  assert.deepEqual(result.rows.map((row) => `${row.identifier} ${row.repo}#${row.number}`).sort(), ["LUM-13 lumen-demo/mobile-app#31", "LUM-3 lumen-demo/checkout-web#102"]);
  const groups = rules.groupPrs(result.rows);
  // mobile-app#31 asks for the viewer's review, so it is under Needs my review despite failing checks.
  assert.deepEqual(groups.map((g) => g.group), ["review", "draft"]);
  // Each row names its branch, which Search matches on.
  assert.ok(result.rows.every((row) => typeof row.branch === "string" && row.branch.length > 0), JSON.stringify(result.rows.map((row) => row.branch)));
  // Cached for a minute; nothing new goes to GitHub.
  await list.getPrList({});
  assert.equal((await ghCalls()).length, before + 1);
});

test("every gh call the PR tests made is one the fake knows", async () => {
  const calls = await ghCalls();
  assert.ok(calls.length > 20);
  for (const args of calls) assert.ok(["api", "pr", "run"].includes(args[0]), args.join(" "));
});

test("the ops fixture set is another workspace, with notifications interleaving the default set's", async () => {
  const { seed } = (await import(resolve(fake, "fixtures.mjs"))) as { seed(now?: number, variant?: string): { issues: { identifier: string; title: string }[]; notifications: { created_at: string }[] } };
  const now = Date.parse("2026-12-01T12:00:00Z");
  const base = seed(now, "default");
  const ops = seed(now, "ops");
  assert.equal(ops.issues[0]!.identifier, "OPS-1");
  assert.notEqual(ops.issues[0]!.title, base.issues[0]!.title);
  assert.ok(ops.notifications.every((item, index) => item.created_at < base.notifications[index]!.created_at));
});

test("real-mode startup checks localhost and selects a non-default workspace by slug", async () => {
  const resolveWorkspace = (slug: string, server = "http://localhost:8080", override = "") =>
    spawnSync(process.execPath, [resolve(fake, "../real-multica.mjs")], {
      encoding: "utf8",
      env: {
        ...process.env,
        MULTICA_CLI_PATH: join(fake, "multica"),
        MULTICA_SERVER_URL: override,
        FAKE_MULTICA_SERVER_URL: server,
        PASEO_DEV_REAL_WORKSPACE: slug,
      },
    });
  for (const server of ["", "https://localhost.example.invalid", "https://localhost@remote.invalid"]) {
    const result = resolveWorkspace("ops", server);
    assert.equal(result.status, 1);
    assert.match(result.stderr, /localhost server_url/);
  }
  assert.equal(resolveWorkspace("ops", "http://localhost", "https://remote.invalid").status, 1);
  const missing = resolveWorkspace("");
  assert.equal(missing.status, 1);
  assert.match(missing.stderr, /No accessible workspace with slug "testbed"/);
  const selected = resolveWorkspace("ops", "http://127.0.0.1:8080");
  assert.equal(selected.status, 0, selected.stderr);
  const { DEFAULT_CONNECTION, withConnection } = await import("./connection.ts");
  const { streamCredentials } = await import("./api.ts");
  const workspaceId = selected.stdout.trim();
  await withConnection({ ...DEFAULT_CONNECTION, workspaceId }, async () => {
    assert.equal((await streamCredentials()).workspaceId, workspaceId);
    assert.deepEqual((await handlers.getPins({})).issues?.map((issue) => issue.identifier), ["OPS-3"]);
    const ticket = await handlers.createIssue({ title: "[testbed] Workspace selection", description: "", projectId: null });
    assert.match(ticket.identifier, /^OPS-/);
  });
  assert.equal((await handlers.searchIssues({ query: "Workspace selection", limit: 5 })).length, 0);
});

test("real-mode perf reports an empty selected workspace before opening the browser", async () => {
  const ops = (await handlers.listWorkspaces({ profile: null })).find((workspace) => workspace.name === "Operations")!;
  writeFileSync(join(dir, "real-workspace"), ops.id);
  // Leave the default workspace populated. Only the selected workspace is empty.
  const empty = join(dir, "perf-ops.json");
  writeFileSync(empty, JSON.stringify({ issues: [] }));
  const result = spawnSync(process.execPath, [resolve(fake, "../perf.mjs"), "--steps", "live", "--url", "http://127.0.0.1:1/"], {
    encoding: "utf8",
    timeout: 10_000,
    env: {
      ...process.env,
      MULTICA_CLI_PATH: join(fake, "multica"),
      MULTICA_SERVER_URL: "",
      FAKE_MULTICA_SERVER_URL: "http://localhost:8080",
      FAKE_MULTICA_STATE: join(dir, "perf.json"),
      PASEO_DEV_HOME: dir,
      PASEO_DEV_REAL_MULTICA: "1",
      PASEO_DEV_REAL_WORKSPACE: "ops",
    },
  });
  assert.equal(result.status, 1, result.stderr);
  assert.match(result.stderr, /workspace has no tickets/);
  assert.deepEqual(JSON.parse(readFileSync(empty, "utf8")).issues, []);
});

test("comment and chat files come from their workspace", async () => {
  const { downloadAttachment } = await import("./api.ts");
  const { withConnection } = await import("./connection.ts");
  const { listChats, getChat } = await import("./chat.ts");
  const ticket = await handlers.getIssue({ id: "LUM-18" });
  const { threads } = await handlers.getComments({ issueId: ticket.id });
  const comparison = threads.find(thread => thread.root.content === "Comparison")!.root;
  assert.equal(comparison.attachments, 3);
  assert.deepEqual(comparison.files?.map(f => f.name), ["before.png", "after.png", "report.pdf"]);
  const builder = (await listChats({})).chats.find(c => c.agentName === "Builder")!;
  const chat = await getChat({ chatId: builder.id });
  assert.deepEqual(chat.messages.flatMap(m => m.files ?? []).map(f => f.id), ["weekly", "daily"]);
  assert.equal((await downloadAttachment("weekly")).length, chat.messages[1]!.files![0]!.size);
  await assert.rejects(downloadAttachment("routing"), /404/);
  const ops = (await handlers.listWorkspaces({ profile: null }))[1]!.id;
  for (const flags of [{ profile: "ops", workspaceId: null }, { profile: null, workspaceId: ops }]) {
    await withConnection({ id: "ops", label: "Operations", ...flags }, async () => {
      assert.equal((await downloadAttachment("routing"))[0], 137);
      await assert.rejects(downloadAttachment("weekly"), /404/);
    });
  }
});

test("connections: a profile or a workspace id reaches another workspace, through the CLI and the API", async () => {
  const { withConnection, connectionKey, DEFAULT_CONNECTION } = await import("./connection.ts");
  const hub = await import("./watch/hub.ts");
  const workspaces = await handlers.listWorkspaces({ profile: null });
  assert.deepEqual(workspaces.map((item) => item.name), ["Lumen", "Operations"]);
  const opsId = workspaces[1]!.id;
  const byProfile = { id: "ops", label: "Operations", profile: "ops", workspaceId: null };
  const byWorkspace = { id: "ops-ws", label: "Ops by id", profile: null, workspaceId: opsId };
  for (const connection of [byProfile, byWorkspace]) {
    const issues = await withConnection(connection, () => handlers.getIssues({ projectIds: null }));
    assert.ok(issues.every((issue) => issue.identifier.startsWith("OPS-")), connection.id);
    // Pins come from the HTTP API: the profile's own config, or the workspace header.
    const pins = await withConnection(connection, () => handlers.getPins({}));
    assert.deepEqual(pins.issues?.map((issue) => issue.identifier), ["OPS-3"], connection.id);
  }
  const lumen = await handlers.getIssues({ projectIds: null });
  assert.ok(lumen.every((issue) => issue.identifier.startsWith("LUM-")));
  // A write in one connection stays there and only reaches its own subscribers.
  const heard: Record<string, string[][]> = { default: [], ops: [] };
  const stopDefault = hub.listen(connectionKey(DEFAULT_CONNECTION), (event) => void heard.default!.push(event.topics));
  const stopOps = hub.listen(connectionKey(byProfile), (event) => void heard.ops!.push(event.topics));
  const opsTicket = await withConnection(byProfile, () => handlers.getIssue({ id: "OPS-5" }));
  await withConnection(byProfile, () => handlers.setStatus({ issueId: opsTicket.id, status: "in_review" }));
  stopDefault();
  stopOps();
  assert.deepEqual(heard.default, []);
  assert.deepEqual(heard.ops, [["issues", `issue:${opsTicket.id}`]]);
  assert.equal((await withConnection(byProfile, () => handlers.getIssue({ id: "OPS-5" }))).statusCategory, "in_review");
  assert.notEqual((await handlers.getIssue({ id: "LUM-5" })).statusCategory, "in_review");
  const log = readFileSync(join(dir, "calls.log"), "utf8");
  assert.match(log, /--profile ops/);
  assert.match(log, new RegExp(`--workspace-id ${opsId}`));
  // A profile that isn't set up fails with the CLI's reason.
  await assert.rejects(withConnection({ ...byProfile, id: "x", profile: "missing" }, () => handlers.getIssues({ projectIds: null })), /not configured/);
});


test("live: every configured connection has a watcher, and the hooks (phone push) run for each", async () => {
  const { startLive } = await import("./watch/live.ts");
  const { DEFAULT_CONNECTION } = await import("./connection.ts");
  const ops = { id: "ops-1a2b", label: "Operations", profile: "ops", workspaceId: null };
  const list = [DEFAULT_CONNECTION, ops];
  const seen = new Map<string, { count: number; first: string | undefined }>();
  let done!: () => void;
  const both = new Promise<void>((resolve) => (done = resolve));
  const server = { handle() {} } as unknown as Parameters<typeof startLive>[0];
  const all = { list: async () => list, resolve: async () => DEFAULT_CONNECTION, subscribe: () => () => {} };
  const stop = startLive(server, all, [
    (_previous, next, source) => {
      seen.set(source.connection.id, { count: source.connectionCount, first: next.notifications[0]?.issue_identifier as string | undefined });
      if (seen.size === 2) done();
    },
  ]);
  try {
    await Promise.race([both, new Promise((_, fail) => setTimeout(() => fail(new Error("no poll from both connections")), 20_000))]);
  } finally {
    stop();
  }
  assert.equal(seen.get("default")?.count, 2);
  assert.equal(seen.get("ops-1a2b")?.count, 2);
  // Earlier tests may have archived the default inbox; whatever is left is Lumen's.
  assert.match(seen.get("default")?.first ?? "LUM-", /^LUM-/);
  assert.match(seen.get("ops-1a2b")?.first ?? "", /^OPS-/);
});

test("connections: every command family gets --profile and --workspace-id as flags, never as arguments", async () => {
  const { withConnection } = await import("./connection.ts");
  const { pollSnapshot } = await import("./watch/snapshot.ts");
  const { runMultica } = await import("./cli.ts");
  const { getTicketPrs } = await import("./prs.ts");
  const { writeFileSync } = await import("node:fs");
  const opsId = (await handlers.listWorkspaces({ profile: null }))[1]!.id;
  const ops = { id: "ops-both", label: "Operations", profile: "ops", workspaceId: opsId };
  const parsed = join(dir, "parsed.log");
  writeFileSync(parsed, "");
  await withConnection(ops, async () => {
    await handlers.getTree({});
    // The ticket list comes over GET /api/issues (issue #128), which picks the workspace by its header.
    const issues = await handlers.getIssues({ projectIds: null });
    assert.ok(issues.length > 0 && issues.every((issue) => issue.identifier.startsWith("OPS-")));
    const ticket = issues.find((issue) => issue.identifier === "OPS-1")!;
    await handlers.getIssues({ projectIds: [ticket.projectId!] });
    await handlers.getIssue({ id: ticket.id });
    await handlers.getAgents({});
    await handlers.getComments({ issueId: ticket.id });
    await handlers.addComment({ issueId: ticket.id, content: "From the flags test", parentId: null });
    await handlers.whoami({});
    await handlers.listStatuses({ projectId: ticket.projectId });
    await handlers.listStatuses({ projectId: null });
    await handlers.setStatus({ issueId: ticket.id, status: "in_progress" });
    const agents = await handlers.getUsableAgents({});
    await handlers.assignIssue({ issueId: ticket.id, agentId: agents[0]!.id });
    await handlers.assignIssue({ issueId: ticket.id, agentId: null });
    // Search in another connection finds that connection's tickets (the flags used to land after "--").
    const found = await handlers.searchIssues({ query: ticket.title.split(" ")[0]! });
    assert.ok(found.length > 0 && found.every((hit) => hit.identifier.startsWith("OPS-")), JSON.stringify(found.map((hit) => hit.identifier)));
    const inbox = await handlers.getInboxList({ filter: "inbox" });
    await handlers.getInboxList({ filter: "archived" });
    await handlers.getInboxCount({});
    if (inbox[0]) await handlers.runInboxAction({ issueId: inbox[0].issueId, notificationId: inbox[0].notificationId, action: "read", until: null });
    await handlers.runInboxBulk({ action: "read_all" });
    const created = await handlers.createIssue({ title: "Flags test", description: "With a description", projectId: null, status: null });
    await handlers.createIssue({ title: "Flags test, no description", description: "", projectId: null, status: null });
    await handlers.updateIssue({ issueId: created.id, change: { kind: "priority", value: "low" } });
    const labels = await handlers.listLabels({});
    await handlers.updateIssue({ issueId: created.id, change: { kind: "addLabel", labelId: labels[0]!.id } });
    const activity = await handlers.getTicketActivity({ issueId: ticket.id });
    const run = activity.runs[0];
    if (run) await handlers.getRunTranscript({ issueId: ticket.id, runId: run.id });
    await getTicketPrs({ issueId: ticket.id });
    const { getTicketWorkDir } = await import("./workdirs.ts");
    await getTicketWorkDir({ issueId: ticket.id });
    await pollSnapshot(runMultica, null);
  });
  const calls = readFileSync(parsed, "utf8").trim().split("\n").map((line) => JSON.parse(line) as { command: string[]; profile: string | null; workspaceId: string | null; output: string | null });
  const families = new Set(calls.map((call) => call.command.join(" ")));
  for (const family of ["daemon status", "project list", "issue get", "issue search", "issue comment", "issue status", "issue assign", "issue create", "issue update", "issue label", "issue runs", "issue timeline", "inbox list", "inbox read", "agent list", "label list", "user profile", "workspace member"]) {
    assert.ok(families.has(family), `${family} was exercised`);
  }
  for (const call of calls) {
    assert.equal(call.profile, "ops", call.command.join(" "));
    assert.equal(call.workspaceId, opsId, call.command.join(" "));
    assert.equal(call.output, "json", call.command.join(" "));
  }
});

test("run directories: a ticket's on this host, gone or elsewhere, and the list for workspace rows", async () => {
  const { getRunWorkDirs, getTicketWorkDir } = await import("./workdirs.ts");
  const issues = await handlers.getIssues({ projectIds: null });
  const id = (key: string) => issues.find((issue) => issue.identifier === key)!.id;
  const running = await getTicketWorkDir({ issueId: id("LUM-12") });
  assert.equal(running.reason, null);
  assert.equal(running.active, true);
  assert.ok(running.path?.startsWith(join(dir, "runs", "lumen")), running.path ?? "");
  // LUM-1's newest run (stopped by an earlier test, or in flight) has a directory; its older run's is gone.
  assert.ok((await getTicketWorkDir({ issueId: id("LUM-1") })).path);
  assert.deepEqual(await getTicketWorkDir({ issueId: id("LUM-8") }), { path: null, rawPath: null, runId: (await getTicketWorkDir({ issueId: id("LUM-8") })).runId, active: false, reason: "The run's directory no longer exists" });
  assert.equal((await getTicketWorkDir({ issueId: id("LUM-10") })).reason, "This ticket's runs ran on another machine");
  assert.equal((await getTicketWorkDir({ issueId: id("LUM-2") })).reason, "No run of this ticket has a working directory");
  const dirs = await getRunWorkDirs({});
  const keys = dirs.map((entry) => issues.find((issue) => issue.id === entry.issueId)!.identifier).sort();
  // The task snapshot's runs: every one in flight and each agent's latest finished one, on this host, still on disk.
  assert.ok(keys.includes("LUM-12") && keys.includes("LUM-6"), keys.join(","));
  assert.ok(!keys.includes("LUM-10") && !keys.includes("LUM-8"), keys.join(","));
});

test("command prompt: a harmless command runs in the ticket's run directory, resolved on the server", async () => {
  const { commandHandlers } = await import("./command-handlers.ts");
  const { CommandRunner, LIMITS } = await import("./commands.ts");
  const issues = await handlers.getIssues({ projectIds: null });
  const id = (key: string) => issues.find((issue) => issue.identifier === key)!.id;
  const registered = new Map<string, (input: unknown, context: unknown) => Promise<void>>();
  const server = {
    registerSettings: () => ({ read: async () => ({ status: "ready", revision: "1", values: { allow: true } }), subscribe: () => () => {} }),
    handle: (contract: { name: string }, handler: (input: unknown, context: unknown) => Promise<void>) => void registered.set(contract.name, handler),
  };
  const lines: string[] = [];
  const commands = commandHandlers(server as never, {
    resolve: async () => ({ id: "default", label: "Default", profile: null, workspaceId: null }),
    runner: new CommandRunner({ ...LIMITS, flushMs: 10 }, () => "/bin/sh", (line) => lines.push(line)),
  });
  const run = async (issueId: string, command: string) => {
    const events: { type: string; text?: string; code?: number | null }[] = [];
    await registered.get("multica.command.run")!({ issueId, identifier: "LUM-12", command }, { push: async (event: never) => void events.push(event), signal: new AbortController().signal });
    return events;
  };
  const events = await run(id("LUM-12"), "pwd; printf 'ok\\n'");
  const output = events.filter((event) => event.type === "output").map((event) => event.text).join("");
  assert.ok(output.startsWith(join(dir, "runs", "lumen")), output);
  assert.ok(output.endsWith("/workdir\nok\n"), output);
  assert.equal(events.at(-1)?.code, 0);
  assert.match(lines[0] ?? "", /^\[multica\] command on LUM-12: exit 0/);
  await assert.rejects(run(id("LUM-8"), "pwd"), /no longer exists/);
  await assert.rejects(run(id("LUM-10"), "pwd"), /another machine/);
  commands.stop();
});

test("cli: a value that looks like a flag never reaches multica", async () => {
  const { multicaArgs } = await import("./cli.ts");
  const { withConnection } = await import("./connection.ts");
  const ops = { id: "ops", label: "Operations", profile: "ops", workspaceId: null };
  assert.deepEqual(withConnection(ops, () => multicaArgs(["issue", "search", "--limit", "20", "--", "--profile x"], true)), ["--profile", "ops", "issue", "search", "--limit", "20", "--output", "json", "--", "--profile x"]);
  assert.throws(() => multicaArgs(["issue", "get", "--workspace-id=other"], true), /Refusing/);
  assert.throws(() => multicaArgs(["issue", "get", "-x"], true), /Refusing/);
  await assert.rejects(handlers.setStatus({ issueId: "--workspace-id=other", status: "done" }), /Refusing/);
});

test("PR list cache: a build in flight during a change isn't cached, every connection is cleared, refs are pruned", async () => {
  const { list } = await prs();
  const { withConnection } = await import("./connection.ts");
  const ops = { id: "ops", label: "Operations", profile: "ops", workspaceId: null };
  const summaries = async () => (await ghCalls()).filter((call) => call.join(" ").includes("query PrSummaries")).length;
  await list.getPrList({ refresh: true });
  await withConnection(ops, () => list.getPrList({ refresh: true }));
  let before = await summaries();
  await list.getPrList({});
  await withConnection(ops, () => list.getPrList({}));
  assert.equal(await summaries(), before, "both lists come from the cache");
  // A change lands while a build is running: that build's result isn't kept.
  const running = list.getPrList({ refresh: true });
  list.forgetPrList();
  await running;
  before = await summaries();
  await list.getPrList({});
  assert.ok((await summaries()) > before, "rebuilt after the change, not served from the in-flight build");
  // A change made on one connection clears the other's list too (GitHub state is shared).
  await list.getPrList({});
  await withConnection(ops, () => list.getPrList({}));
  list.forgetPrList();
  // (Its tickets come from the server's copy, issue #128: the rebuild shows as a new GitHub lookup.)
  const opsBefore = await summaries();
  await withConnection(ops, () => list.getPrList({}));
  assert.ok((await summaries()) > opsBefore, "the ops list was rebuilt after a change made on the default connection");
  // The refs map holds only tickets that can still have PRs.
  const all = await handlers.getIssues({ projectIds: null });
  const opsAll = await withConnection(ops, () => handlers.getIssues({ projectIds: null }));
  const open = [...all, ...opsAll].filter((issue) => ["in_progress", "in_review", "blocked", "todo"].includes(issue.statusCategory)).length;
  assert.ok(list.rememberedRefs() <= open, `${list.rememberedRefs()} <= ${open}`);
});

test("PR list: tickets from the server's copy, each ticket's comments and links over HTTP, nothing per ticket from the CLI (issue #128)", async () => {
  const { list } = await prs();
  const { readFileSync, writeFileSync } = await import("node:fs");
  const log = process.env.FAKE_MULTICA_LOG!;
  list.forgetPrList();
  // Forget the remembered refs too: a fresh process asks every open ticket.
  const { withConnection } = await import("./connection.ts");
  await withConnection({ id: "fresh-pr-list", label: "Fresh", profile: null, workspaceId: null }, async () => {
    writeFileSync(log, "");
    const result = await list.getPrList({ refresh: true });
    assert.ok(result.rows.length > 0);
  });
  const calls = readFileSync(log, "utf8").trim().split("\n").map((line) => line.replace(/^\S+ (multica|api) /, ""));
  assert.equal(calls.filter((call) => /^issue (get|comment list|pull-requests|list)/.test(call)).length, 0, calls.filter((call) => !call.startsWith("GET")).join("\n"));
  assert.ok(calls.some((call) => /^GET \/api\/issues\/[^/]+\/comments/.test(call)));
  assert.ok(calls.some((call) => /^GET \/api\/issues\/[^/]+\/pull-requests/.test(call)));
});

test("PR list: a first build answers within its budget, finishes the scan in the background and tells the clients (SWE-1465)", async () => {
  const { list } = await prs();
  const { withConnection, connectionKey } = await import("./connection.ts");
  const { listen } = await import("./watch/hub.ts");
  const log = process.env.FAKE_MULTICA_LOG!;
  const ticketReads = () => readFileSync(log, "utf8").split("\n").filter((line) => / api GET \/api\/issues\/[^/]+\/(comments|pull-requests)/.test(line)).length;
  // The full list, from a process that has read every ticket.
  const full = await withConnection({ id: "pr-scan-full", label: "Full", profile: null, workspaceId: null }, async () => (await list.getPrList({ refresh: true })).rows);
  const keys = (rows: { identifier: string; repo: string; number: number }[]) => rows.map((row) => `${row.identifier} ${row.repo}#${row.number}`).sort();
  assert.ok(full.some((row) => row.identifier === "LUM-3"), "LUM-3's PR is only linked, not named in its description");
  const fresh = { id: "pr-scan-fresh", label: "Fresh", profile: null, workspaceId: null };
  const other = { id: "pr-scan-other", label: "Other", profile: null, workspaceId: null };
  const told: string[][] = [];
  const toldOther: string[][] = [];
  const stop = listen(connectionKey(fresh), (event) => void told.push(event.topics));
  const stopOther = listen(connectionKey(other), (event) => void toldOther.push(event.topics));
  commentControl({ readDelayMs: 150 });
  list.setScanBudget(50);
  try {
    await withConnection(fresh, async () => {
      const before = ticketReads();
      const started = performance.now();
      const first = await list.getPrList({ refresh: true });
      assert.ok(performance.now() - started < 1500, `answered in ${Math.round(performance.now() - started)} ms`);
      const scan = list.scanRunning();
      assert.ok(scan, "the scan carries on after the answer");
      // Eight tickets at a time, each with its two reads: at most 16 in flight.
      assert.ok(ticketReads() - before <= 16, `${ticketReads() - before} ticket reads before any answered`);
      // What it has: the PRs descriptions name, not yet one only linked to its ticket.
      assert.ok(!first.rows.some((row) => row.identifier === "LUM-3"), JSON.stringify(keys(first.rows)));
      assert.deepEqual(told, []);
      // Not cached, and a second build joins the scan rather than starting another.
      await list.getPrList({});
      assert.equal(list.scanRunning(), scan);
      await scan;
      assert.deepEqual(told, [["prs"]]);
      const open = (await handlers.getIssues({ projectIds: null })).filter((issue) => ["in_progress", "in_review", "blocked", "todo"].includes(issue.statusCategory)).length;
      assert.equal(ticketReads() - before, 2 * open, "each open ticket read once");
      const after = await list.getPrList({});
      assert.deepEqual(keys(after.rows), keys(full));
      assert.equal(list.scanRunning(), null);
    });
    assert.deepEqual(toldOther, [], "another connection is told nothing");
    // Once the refs are current, the build waits for nothing.
    list.setScanBudget(0);
    const warm = await withConnection(fresh, () => list.getPrList({ refresh: true }));
    assert.deepEqual(keys(warm.rows), keys(full));
    assert.equal(withConnection(fresh, () => list.scanRunning()), null);
  } finally {
    stop();
    stopOther();
    commentControl(null);
    list.setScanBudget(3_000);
  }
});

test("PR list: a ticket whose reads fail holds its slot until both reads end and isn't read again by the build its scan's end triggers (SWE-1465)", async () => {
  const { list } = await prs();
  const { withConnection, connectionKey } = await import("./connection.ts");
  const { listen } = await import("./watch/hub.ts");
  const log = process.env.FAKE_MULTICA_LOG!;
  const peakFile = join(dir, "read-peak.json");
  const ticketReads = () => readFileSync(log, "utf8").split("\n").filter((line) => / api GET \/api\/issues\/[^/]+\/(comments|pull-requests)/.test(line)).length;
  const peak = () => (JSON.parse(readFileSync(peakFile, "utf8")) as { peak: number }).peak;
  const failing = { id: "pr-scan-failing", label: "Failing", profile: null, workspaceId: null };
  const told: string[][] = [];
  const stop = listen(connectionKey(failing), (event) => void told.push(event.topics));
  // Comments fail fast; the linked PRs answer much later, so a worker freed by the failure would
  // start more tickets while those reads are still in flight.
  commentControl({ failCommentRoute: true, failDelayMs: 40, linkedDelayMs: 300 });
  rmSync(peakFile, { force: true });
  list.setScanBudget(50);
  list.setRetryDelay(400);
  try {
    await withConnection(failing, async () => {
      const open = (await handlers.getIssues({ projectIds: null })).filter((issue) => ["in_progress", "in_review", "blocked", "todo"].includes(issue.statusCategory)).length;
      assert.ok(open > 8, `${open} open tickets: more than one round of eight`);
      const before = ticketReads();
      await list.getPrList({});
      const scan = list.scanRunning();
      assert.ok(scan);
      await scan;
      assert.deepEqual(told, [["prs"]]);
      // At least: in the full suite another test's background reads can land in the shared log.
      assert.ok(ticketReads() - before >= 2 * open, `${ticketReads() - before} reads for ${open} open tickets`);
      assert.ok(peak() <= 16, `${peak()} ticket reads in flight at once`);
      // What the client asks when told: the scan's results and errors, no new reads, no new scan.
      let reads = ticketReads();
      const after = await list.getPrList({});
      assert.equal(ticketReads(), reads, "the failed tickets aren't read again at once");
      assert.equal(list.scanRunning(), null);
      assert.equal(after.errors.length, open, after.errors.join("\n"));
      assert.ok(after.errors.every((error) => /^LUM-\d+: /.test(error)), after.errors[0]);
      assert.deepEqual(told, [["prs"]], "no second scan, no second prs");
      // A refresh (pull to refresh) reads them again without waiting for the delay.
      list.setScanBudget(5_000);
      const refreshed = await list.getPrList({ refresh: true });
      assert.equal(ticketReads() - reads, 2 * open, "a refresh retries every failed ticket");
      assert.equal(refreshed.errors.length, open);
      list.setScanBudget(50);
      reads = ticketReads();
      // After the retry delay (doubled: this is each ticket's second failure), a build reads them
      // again, and with the switch off they recover.
      commentControl(null);
      list.forgetPrList();
      await list.getPrList({});
      assert.equal(ticketReads(), reads, "still inside the doubled delay");
      await new Promise((done) => setTimeout(done, 850));
      list.forgetPrList();
      const recovered = await list.getPrList({});
      await list.scanRunning();
      assert.ok(ticketReads() > reads, "read again after the delay");
      const fresh = recovered.errors.length === 0 ? recovered : await list.getPrList({});
      assert.deepEqual(fresh.errors, []);
      assert.ok(fresh.rows.some((row) => row.identifier === "LUM-3"));
    });
  } finally {
    stop();
    commentControl(null);
    rmSync(peakFile, { force: true });
    list.setScanBudget(3_000);
    list.setRetryDelay(30_000);
  }
});

// The comment outbox's sends (issue #68), against the fake's latency and failure switches
// (scripts/fake-multica/cli.mjs, comment-control.json).
function commentControl(value: Record<string, unknown> | null) {
  const path = join(dir, "comment-control.json");
  if (value) writeFileSync(path, JSON.stringify(value));
  else rmSync(path, { force: true });
}

test("a comment sent again under the same outbox id is posted once", async () => {
  const ticket = await handlers.getIssue({ id: "LUM-12" });
  const count = async () => (await handlers.getComments({ issueId: ticket.id })).threads.length;
  const before = await count();
  const first = await handlers.addComment({ issueId: ticket.id, content: "Once only", parentId: null, clientId: "outbox-test-1" });
  const again = await handlers.addComment({ issueId: ticket.id, content: "Once only", parentId: null, clientId: "outbox-test-1", retry: true });
  assert.equal(again.id, first.id);
  assert.equal(first.replayed, false);
  assert.equal(again.replayed, true);
  assert.equal(await count(), before + 1);
  assert.match(readFileSync(process.env.FAKE_MULTICA_LOG!, "utf8"), /comment add \S+ --content-stdin --idempotency-key paseo-outbox-test-1/);
});

test("posted but reported failed: the retry returns that comment instead of a second one", async () => {
  const ticket = await handlers.getIssue({ id: "LUM-12" });
  const before = (await handlers.getComments({ issueId: ticket.id })).threads.length;
  commentControl({ fail: "after", times: 1 });
  await assert.rejects(handlers.addComment({ issueId: ticket.id, content: "Lost answer", parentId: null, clientId: "outbox-test-2" }), /connection reset/);
  const retried = await handlers.addComment({ issueId: ticket.id, content: "Lost answer", parentId: null, clientId: "outbox-test-2", retry: true });
  assert.equal(retried.replayed, true);
  const threads = (await handlers.getComments({ issueId: ticket.id })).threads;
  assert.equal(threads.length, before + 1);
  assert.equal(threads.filter((thread) => thread.root.content === "Lost answer").length, 1);
  // Failing before anything is posted: nothing is, and the error says why.
  commentControl({ fail: "before", times: 1 });
  await assert.rejects(handlers.addComment({ issueId: ticket.id, content: "Never", parentId: null, clientId: "outbox-test-3" }), /could not reach the Multica server/);
  assert.equal((await handlers.getComments({ issueId: ticket.id })).threads.length, before + 1);
});

test("a slow comment still arrives, and a write never waits behind slow reads", async () => {
  const ticket = await handlers.getIssue({ id: "LUM-12" });
  commentControl({ delayMs: 1500 });
  const started = Date.now();
  await handlers.addComment({ issueId: ticket.id, content: "Slow but sure", parentId: null, clientId: "outbox-test-4" });
  assert.ok(Date.now() - started >= 1500);
  // Every read takes 2 s now; a ticket page's worth of them is in flight when the comment goes.
  commentControl({ readDelayMs: 2000 });
  try {
    const reads = Promise.all([0, 1, 2].map(() => handlers.getTicketActivity({ issueId: ticket.id })));
    await new Promise((done) => setTimeout(done, 100));
    const write = Date.now();
    await handlers.addComment({ issueId: ticket.id, content: "Not behind the reads", parentId: null, clientId: "outbox-test-5" });
    assert.ok(Date.now() - write < 1500, `the comment took ${Date.now() - write} ms`);
    await reads;
  } finally {
    commentControl(null);
  }
});

test("a comment for the ticket's agent queues a run behind its current one, linked to the comment", async () => {
  const ticket = await handlers.getIssue({ id: "LUM-12" });
  const posted = await handlers.addComment({ issueId: ticket.id, content: "One more thing", parentId: null, clientId: "outbox-test-6" });
  const runs = (await handlers.getTicketActivity({ issueId: ticket.id })).runs;
  const queued = runs.find((run) => run.triggerCommentId === posted.id);
  assert.equal(queued?.status, "queued");
  assert.equal(queued?.agentName, "Builder");
  assert.ok(runs.some((run) => run.status === "running" && run.agentName === "Builder"));
  // Nobody is assigned and nobody is mentioned: Multica starts no one.
  const created = await handlers.createIssue({ title: "Unassigned", description: "", projectId: null });
  const plain = await handlers.addComment({ issueId: created.id, content: "Just a note", parentId: null });
  assert.ok(!(await handlers.getTicketActivity({ issueId: created.id })).runs.some((run) => run.triggerCommentId === plain.id));
});

// Issue #188, as a real 0.14.1 server did it: the up arrow posts the same text with --steer into the
// running turn and removes the original and its queued run; withdraw cancels the queued run and
// removes the comment. Each is safe to repeat.
test("a queued comment goes into the running turn once, or is taken back; nothing changes when it can't", async () => {
  const state = () => JSON.parse(readFileSync(join(dir, "state.json"), "utf8")) as { comments: { id: string; content: string; parent_id: string | null }[]; runs: { id: string; status: string; agent_id: string; trigger_comment_id?: string; dispatched_at?: string | null }[]; supplements?: { comment_id: string; task_id: string }[] };
  const ticket = await handlers.getIssue({ id: "LUM-12" });
  const posted = await handlers.addComment({ issueId: ticket.id, content: "Use the staging keys, please", parentId: null, clientId: "outbox-steer-1" });
  const activity = await handlers.getTicketActivity({ issueId: ticket.id });
  const queued = activity.runs.find((run) => run.triggerCommentId === posted.id)!;
  assert.equal(queued.status, "queued");
  const running = activity.runs.find((run) => run.status === "running" && run.agentName === "Builder")!;
  assert.equal(running.canSupplement, true);
  const comments = await handlers.getComments({ issueId: ticket.id });
  const mine = comments.threads.find((thread) => thread.root.id === posted.id)!.root;
  assert.equal(mine.mine, true);
  assert.equal(mine.attachments, 0);
  // A double tap: both calls get the one move.
  const [first, second] = await Promise.all([
    handlers.moveQueuedComment({ issueId: ticket.id, commentId: posted.id, runId: queued.id, action: "steer" }),
    handlers.moveQueuedComment({ issueId: ticket.id, commentId: posted.id, runId: queued.id, action: "steer" }),
  ]);
  assert.equal(first.outcome, "steered");
  assert.equal(first.agentName, "Builder");
  assert.deepEqual(second, first);
  const after = state();
  assert.ok(!after.comments.some((comment) => comment.id === posted.id), "the original is gone");
  const copies = after.comments.filter((comment) => comment.content.endsWith("Use the staging keys, please"));
  assert.equal(copies.length, 1, "one comment in the thread");
  assert.equal(copies[0]!.id, first.commentId);
  assert.match(copies[0]!.content, /^\[@Builder\]\(mention:\/\/agent\//);
  assert.deepEqual(after.supplements?.filter((item) => item.comment_id === first.commentId).map((item) => item.task_id), [running.id], "in the running turn once");
  assert.equal(after.runs.find((run) => run.id === queued.id)?.status, "cancelled");
  assert.ok(!after.runs.some((run) => run.status === "queued" && (run.trigger_comment_id === first.commentId || run.trigger_comment_id === posted.id)), "no follow-up run for it");
  // Again later: the comment isn't there any more, and nothing is posted twice.
  assert.equal((await handlers.moveQueuedComment({ issueId: ticket.id, commentId: posted.id, runId: queued.id, action: "steer" })).outcome, "gone");
  assert.equal(state().comments.filter((comment) => comment.content.endsWith("Use the staging keys, please")).length, 1);

  // Lose one response (idempotent replay), then every response (recover a new root from the
  // comment list and the run's supplement_comment_ids). Identical earlier copies don't count.
  for (const times of [1, 3]) {
    const original = await handlers.addComment({ issueId: ticket.id, content: "Check the totals", parentId: null, clientId: `lost-steer-${times}` });
    const run = state().runs.find((item) => item.trigger_comment_id === original.id)!;
    commentControl({ fail: "after", times });
    try {
      const moved = await handlers.moveQueuedComment({ issueId: ticket.id, commentId: original.id, runId: run.id, action: "steer" });
      assert.equal(moved.outcome, "steered");
      const saved = state();
      assert.equal(saved.comments.filter((item) => item.id === moved.commentId).length, 1);
      assert.ok(!saved.comments.some((item) => item.id === original.id));
      assert.deepEqual(saved.supplements?.filter((item) => item.comment_id === moved.commentId).map((item) => item.task_id), [running.id]);
      assert.deepEqual(saved.runs.filter((item) => item.trigger_comment_id === original.id || item.trigger_comment_id === moved.commentId).map((item) => item.status), ["cancelled"]);
    } finally {
      commentControl(null);
    }
  }

  // A run that can't take added messages (Docs Bot's): nothing changes.
  const docs = await handlers.getIssue({ id: "LUM-6" });
  const waiting = await handlers.addComment({ issueId: docs.id, content: "Also rank by recency", parentId: null, clientId: "outbox-steer-2" });
  const docsRuns = (await handlers.getTicketActivity({ issueId: docs.id })).runs;
  assert.equal(docsRuns.find((run) => run.status === "running")?.canSupplement, undefined);
  const docsQueued = docsRuns.find((run) => run.triggerCommentId === waiting.id)!;
  assert.equal((await handlers.moveQueuedComment({ issueId: docs.id, commentId: waiting.id, runId: docsQueued.id, action: "steer" })).outcome, "unsupported");
  assert.equal(state().runs.find((run) => run.id === docsQueued.id)?.status, "queued");

  // Withdrawn: the queued run cancelled, the comment gone, its text and place returned for Edit and Undo.
  const withdrawn = await handlers.moveQueuedComment({ issueId: docs.id, commentId: waiting.id, runId: docsQueued.id, action: "withdraw" });
  assert.deepEqual(withdrawn, { outcome: "withdrawn", agentName: "Docs Bot", commentId: null, content: "Also rank by recency", parentId: null });
  assert.ok(!state().comments.some((comment) => comment.id === waiting.id));
  assert.equal(state().runs.find((run) => run.id === docsQueued.id)?.status, "cancelled");

  // The run ahead ended before the tap: nothing changes, the follow-up run takes it.
  const later = await handlers.addComment({ issueId: ticket.id, content: "And log the retries", parentId: null, clientId: "outbox-steer-3" });
  const laterRun = (await handlers.getTicketActivity({ issueId: ticket.id })).runs.find((run) => run.triggerCommentId === later.id)!;
  const raw = state();
  raw.runs.find((run) => run.id === running.id)!.status = "completed";
  writeFileSync(join(dir, "state.json"), JSON.stringify(raw));
  assert.equal((await handlers.moveQueuedComment({ issueId: ticket.id, commentId: later.id, runId: laterRun.id, action: "steer" })).outcome, "ended");
  assert.equal(state().runs.find((run) => run.id === laterRun.id)?.status, "queued");
  // Its run started meanwhile: the comment stays.
  const started = state();
  Object.assign(started.runs.find((run) => run.id === laterRun.id)!, { status: "running", dispatched_at: new Date().toISOString() });
  writeFileSync(join(dir, "state.json"), JSON.stringify(started));
  assert.equal((await handlers.moveQueuedComment({ issueId: ticket.id, commentId: later.id, runId: laterRun.id, action: "withdraw" })).outcome, "started");
  assert.ok(state().comments.some((comment) => comment.id === later.id));
  const log = readFileSync(join(dir, "calls.log"), "utf8");
  assert.match(log, /issue comment add \S+ --content-stdin --steer \S+ --idempotency-key paseo-steer-\S+ --output json\n/);
  assert.match(log, /issue comment delete \S+\n/);
});

// The fake agent provider (scripts/fake-agent) calls the plugin's agent tools the way a real agent
// does: over the MCP server Paseo hands its session. Here a stand-in for that server runs the real
// tools (server/agent-tools.ts) against a stand-in Paseo, and a scripted turn's CALL lines must
// land on the ticket: the note as a comment from the agent, the status by hand.
test("fake agent: a scripted turn calls the plugin's agent tools over MCP; its note and status land on the ticket", async () => {
  const { localTools } = await import("./agent-tools.ts");
  const { stubPaseo } = await import("./paseo-fixtures.ts");
  const { paseoBackend } = await import("./paseo-backend.ts");
  const { withConnection } = await import("./connection.ts");
  const local = { id: "paseo", label: "Local", profile: null, workspaceId: null, type: "paseo" as const };
  const paseo = stubPaseo();
  const tools = localTools(paseo, local, { id: "33333333-3333-4333-8333-333333333333", workspaceId: "wks_aaaa000000000003", provider: "fake-agent" });
  const seen: string[] = [];
  const mcp = createServer(async (request, response) => {
    let body = "";
    for await (const chunk of request) body += chunk;
    const message = JSON.parse(body) as { id?: number; method: string; params?: { name: string; arguments: unknown } };
    seen.push(`${request.headers.authorization} ${message.method}${message.params?.name ? ` ${message.params.name}` : ""}`);
    if (message.id === undefined) return void response.writeHead(202).end();
    let result: unknown = { protocolVersion: "2025-03-26", capabilities: { tools: {} }, serverInfo: { name: "stand-in", version: "1" } };
    if (message.method === "tools/call") {
      const tool = tools.find((item) => item.name === message.params!.name)!;
      const answer = (await tool.execute(message.params!.arguments, {} as never)) as { text: string; isError?: boolean };
      result = { content: [{ type: "text", text: answer.text }], isError: answer.isError === true };
    }
    response.writeHead(200, { "content-type": "text/event-stream", "mcp-session-id": "s-1" }).end(`event: message\ndata: ${JSON.stringify({ jsonrpc: "2.0", id: message.id, result })}\n\n`);
  });
  await new Promise<void>((done) => mcp.listen(0, "127.0.0.1", done));
  const port = (mcp.address() as { port: number }).port;
  try {
    let provider: { connect(request: unknown): Promise<{ send(input: unknown): Promise<void>; onEvent(listener: (event: Record<string, any>) => void): () => void; close(): Promise<void> }> } | undefined;
    const { default: contribute } = await import("../scripts/fake-agent/index.server.ts");
    contribute({ registerProvider: (definition: never) => void (provider = definition) } as never);
    const connection = await provider!.connect({ versions: [1], capabilities: ["prompt.message", "session.configure", "session.persistence", "permission"] });
    const events: Record<string, any>[] = [];
    connection.onEvent((event) => events.push(event));
    await connection.send({ type: "session.open", requestId: "r-1", sessionId: "s-1", config: { cwd: dir, model: "echo-1", env: {}, settings: {}, mcpServers: { paseo: { type: "http", url: `http://127.0.0.1:${port}/mcp/agents`, headers: { Authorization: "Bearer test-token" } } } } });
    const text = ["Check the router docs", 'CALL: multica_add_note {"text":"The router docs still describe version 5."}', 'CALL: multica_set_status {"status":"blocked"}', "REPLY: Noted the stale docs and marked the ticket Blocked."].join("\n");
    await connection.send({ type: "session.prompt", sessionId: "s-1", prompt: { clientMessageId: "m-1", input: { type: "message", content: [{ type: "text", text }] } } });
    for (let i = 0; i < 200 && !events.some((event) => event.type === "session.turn" && event.state === "completed"); i++) await new Promise((done) => setTimeout(done, 10));
    await connection.close();
    const calls = events.filter((event) => event.type === "timeline.item" && event.item.type === "tool_call" && event.item.status !== "running").map((event) => [event.item.name, event.item.status, event.item.detail.text]);
    assert.deepEqual(calls.slice(0, 2), [
      ["multica_add_note", "completed", "Added the note to the ticket."],
      ["multica_set_status", "completed", "Set the ticket to Blocked."],
    ]);
    assert.ok(seen.every((line) => line.startsWith("Bearer test-token ")));
    assert.ok(seen.some((line) => line.endsWith("tools/call multica_set_status")));
    // On the ticket: the note as a comment from the agent, and the status set by hand.
    const backend = paseoBackend(paseo);
    await withConnection(local, async () => {
      const ticket = await backend.issue({ id: "LW-3" });
      assert.equal(ticket.statusKey, "blocked");
      const { threads } = await backend.comments({ issueId: "LW-3" });
      const note = threads.find((thread) => thread.root.content === "The router docs still describe version 5.");
      assert.equal(note?.root.authorName, "Fake agent");
      assert.equal(note?.root.authorIsAgent, true);
    });
    const reply = events.find((event) => event.type === "timeline.item" && event.item.type === "assistant_message");
    assert.equal(reply?.item.text, "Noted the stale docs and marked the ticket Blocked.");
  } finally {
    mcp.close();
  }
});

// Issue #96: the fake agent provider asks a permission ([ask]) and waits. Paseo keeps such an agent
// running with the request pending; a stand-in Paseo carrying that very request shows the ticket
// waiting on you (board card, inbox row, Agents page), still In Progress. Allowed through the
// plugin, the answer reaches the fake agent, which runs its tool call and replies, and the ticket is
// working again.
test("fake agent: a pending permission is 'waiting' on the ticket until it is allowed", async () => {
  const { stubPaseo, AGENTS } = await import("./paseo-fixtures.ts");
  const { paseoBackend } = await import("./paseo-backend.ts");
  const { withConnection } = await import("./connection.ts");
  const local = { id: "paseo", label: "Local", profile: null, workspaceId: null, type: "paseo" as const };
  let provider: { connect(request: unknown): Promise<{ send(input: unknown): Promise<void>; onEvent(listener: (event: Record<string, any>) => void): () => void; close(): Promise<void> }> } | undefined;
  const { default: contribute } = await import("../scripts/fake-agent/index.server.ts");
  contribute({ registerProvider: (definition: never) => void (provider = definition) } as never);
  const connection = await provider!.connect({ versions: [1], capabilities: ["prompt.message", "session.configure", "session.persistence", "permission"] });
  const events: Record<string, any>[] = [];
  connection.onEvent((event) => events.push(event));
  const until = async (check: () => boolean) => {
    for (let i = 0; i < 200 && !check(); i++) await new Promise((done) => setTimeout(done, 10));
    assert.ok(check());
  };
  try {
    await connection.send({ type: "session.open", requestId: "r-1", sessionId: "s-1", config: { cwd: dir, model: "echo-1", env: {}, settings: {} } });
    await connection.send({ type: "session.prompt", sessionId: "s-1", prompt: { clientMessageId: "m-1", input: { type: "message", content: [{ type: "text", text: "Rotate the keys [ask]\nTOOL: ./rotate-keys\nREPLY: Rotated." }] } } });
    await until(() => events.some((event) => event.type === "session.permission"));
    const request = events.find((event) => event.type === "session.permission")!.request;
    assert.equal(request.title, "Run ./rotate-keys");
    // No reply yet: the turn waits on the answer.
    assert.equal(events.some((event) => event.type === "session.turn" && event.state === "completed"), false);

    const agentId = "44444444-4444-4444-8444-444444444444";
    const asking = { ...AGENTS[0]!, id: agentId, workspaceId: "wks_aaaa000000000003", status: "running", activeTurn: { turnId: "turn-1", startedAt: "2026-03-02T11:01:00.000Z" }, pendingPermissions: [request], attentionTimestamp: "2026-03-02T11:01:05.000Z", createdAt: "2026-03-02T11:00:00.000Z", updatedAt: "2026-03-02T11:01:05.000Z" };
    const paseo = stubPaseo({ agents: [...AGENTS, asking] });
    const backend = paseoBackend(paseo);
    await withConnection(local, async () => {
      const card = (await backend.issues({ projectIds: null })).find((item) => item.identifier === "LW-3")!;
      assert.deepEqual(card.activity, { state: "waiting", agentId: "fake-agent", agentName: "Fake agent" });
      assert.equal(card.statusKey, "in_progress");
      const row = (await backend.inboxList({ filter: "inbox" })).find((item) => item.identifier === "LW-3");
      assert.equal(row?.activity?.state, "waiting");
      assert.equal(row?.preview.includes("rotate-keys"), true);
      const echo = (await backend.agents({})).find((item) => item.id === "fake-agent/echo-1")!;
      assert.equal(echo.waiting, true);
      assert.equal(echo.group, "Fake agent");

      const shown = (await backend.ticketActivity({ issueId: "LW-3" })).permissions![0]!;
      assert.equal(shown.title, "Run ./rotate-keys");
      await backend.respondPermission({ issueId: "LW-3", agentId: shown.agentId, requestId: request.id, allow: true });
      assert.deepEqual(paseo.permissionAnswers, [{ agentId, requestId: request.id, behavior: "allow" }]);
      // Paseo hands the answer to the agent's provider.
      await connection.send({ type: "session.permission", sessionId: "s-1", permissionId: request.id, response: { behavior: "allow" } });
      const after = (await backend.issues({ projectIds: null })).find((item) => item.identifier === "LW-3")!;
      assert.equal(after.activity?.state, "running");
      assert.equal(after.statusKey, "in_progress");
    });
    await until(() => events.some((event) => event.type === "session.turn" && event.state === "completed"));
    assert.equal(events.find((event) => event.type === "timeline.item" && event.item.type === "assistant_message")?.item.text, "Rotated.");
  } finally {
    await connection.close();
  }
});

// Chat on a local connection (issue #106): the real chat handlers against a stand-in Paseo whose chat
// agent is the fake agent provider. Paseo's part is bridged by hand: a turn the stand-in starts goes
// to the provider as a prompt, and the provider's answer, failure or permission request comes back to
// the stand-in. The provider refuses a prompt while a turn runs, as a real one does, so the plugin must
// hand it one message per turn.
test("fake agent: a local chat answers each message in its own turn, in order, once; a failure and a permission", async () => {
  const { stubPaseo } = await import("./paseo-fixtures.ts");
  const { paseoBackend } = await import("./paseo-backend.ts");
  const { pumpChat, chatQueuesIdle } = await import("./paseo-chat.ts");
  const { withConnection } = await import("./connection.ts");
  const local = { id: "paseo", label: "Local", profile: null, workspaceId: null, type: "paseo" as const };
  let provider: { connect(request: unknown): Promise<{ send(input: unknown): Promise<void>; onEvent(listener: (event: Record<string, any>) => void): () => void; close(): Promise<void> }> } | undefined;
  const { default: contribute } = await import("../scripts/fake-agent/index.server.ts");
  contribute({ registerProvider: (definition: never) => void (provider = definition) } as never);
  const connection = await provider!.connect({ versions: [1], capabilities: ["prompt.message", "session.configure", "session.persistence", "permission"] });
  const paseo = stubPaseo();
  const backend = paseoBackend(paseo);
  let agentId = "";
  const forwarded = new Set<string>();
  const refused: string[] = [];
  let answer = "";
  connection.onEvent((event) => {
    if (event.type === "timeline.item" && event.item.type === "assistant_message") answer = event.item.text;
    if (event.type === "session.prompt_result" && event.result.type === "failed") refused.push(event.result.error.message);
    if (event.type === "session.permission") paseo.ask(agentId, { id: event.request.id, title: event.request.title, description: event.request.description });
    if (event.type !== "session.turn" || event.state === "started") return;
    if (event.state === "failed") paseo.failTurn(agentId, event.error.message);
    else paseo.finishTurn(agentId, answer);
    // Paseo's turn hook moves the chat's queue on.
    void pumpChat(paseo, agentId);
  });
  // Paseo hands each turn it starts to the provider.
  const bridge = setInterval(async () => {
    const turn = agentId ? paseo.agent(agentId).activeTurn : null;
    if (!turn || forwarded.has(turn.turnId)) return;
    forwarded.add(turn.turnId);
    const { entries } = await paseo.agents.ref(agentId).timeline.refetch({ direction: "tail", limit: 200 });
    const text = entries.filter((entry) => entry.turnId === turn.turnId && entry.item.type === "user_message").map((entry) => entry.item.text).join("\n");
    await connection.send({ type: "session.prompt", sessionId: "s-1", prompt: { clientMessageId: turn.turnId, input: { type: "message", content: [{ type: "text", text }] } } });
  }, 5);
  const lines = async (chatId: string) => (await backend.chat({ chatId })).messages.filter((message) => !message.queued).map((message) => `${message.fromAgent ? "agent" : "you"}: ${message.failure ? `failed (${message.failure})` : message.content}`);
  const settle = async (chatId: string, count: number) => {
    for (let i = 0; i < 600 && (await lines(chatId)).length < count; i++) await new Promise((done) => setTimeout(done, 10));
    await chatQueuesIdle();
    return lines(chatId);
  };
  try {
    await connection.send({ type: "session.open", requestId: "r-1", sessionId: "s-1", config: { cwd: dir, model: "echo-1", env: {}, settings: {} } });
    await withConnection(local, async () => {
      const chat = await backend.chatCreate({ agentId: "fake-agent/echo-1" });
      agentId = paseo.created.agents.at(-1)!.id;
      // Three messages at once: the first runs (each turn takes 200 ms), the others wait for turns of
      // their own.
      process.env.FAKE_AGENT_CONTROL = join(dir, "fake-agent-control.json");
      writeFileSync(process.env.FAKE_AGENT_CONTROL, JSON.stringify({ delayMs: 200 }));
      for (const [n, text] of ["Why does the build cache miss?", "And the payment ones?", "Thanks"].entries()) await backend.chatSend({ chatId: chat.id, content: text, clientId: `chat-010${n}-aaaa` });
      // The same outbox id again sends nothing.
      await backend.chatSend({ chatId: chat.id, content: "Thanks", clientId: "chat-0102-aaaa", retry: true });
      assert.deepEqual(await settle(chat.id, 6), [
        "you: Why does the build cache miss?",
        "agent: Done: Why does the build cache miss?",
        "you: And the payment ones?",
        "agent: Done: And the payment ones?",
        "you: Thanks",
        "agent: Done: Thanks",
      ]);
      assert.deepEqual(refused, []);
      assert.deepEqual(paseo.sends.map((item) => item.delivered), ["turn", "queued", "queued"]);
      writeFileSync(process.env.FAKE_AGENT_CONTROL, "{}");

      // A failed turn, then a permission: Allow, and the answer finishes the turn.
      await backend.chatSend({ chatId: chat.id, content: "Check the logs [fail]", clientId: "chat-0110-aaaa" });
      assert.equal((await settle(chat.id, 8)).at(-1), "agent: failed (The fake agent failed on purpose)");
      await backend.chatSend({ chatId: chat.id, content: "Clear the cache [ask]\nTOOL: rm -rf .cache", clientId: "chat-0111-aaaa" });
      for (let i = 0; i < 400 && !(await backend.chat({ chatId: chat.id })).permissions?.length; i++) await new Promise((done) => setTimeout(done, 10));
      const [asked] = (await backend.chat({ chatId: chat.id })).permissions!;
      assert.equal(asked!.title, "Run rm -rf .cache");
      const row = (await backend.inboxList({ filter: "inbox" })).find((item) => item.chatId === chat.id);
      assert.equal(row?.activity?.state, "waiting");
      await backend.respondPermission({ issueId: row!.issueId, agentId: asked!.agentId, requestId: asked!.requestId, allow: true });
      await connection.send({ type: "session.permission", sessionId: "s-1", permissionId: asked!.requestId, response: { behavior: "allow" } });
      assert.equal((await settle(chat.id, 10)).at(-1), "agent: Done: Clear the cache");
      assert.equal((await backend.inboxList({ filter: "inbox" })).some((item) => item.chatId), false);
      assert.deepEqual(refused, []);
    });
  } finally {
    clearInterval(bridge);
    delete process.env.FAKE_AGENT_CONTROL;
    await connection.close();
  }
});

// Chat with an agent outside any ticket (issue #100): every route the plugin calls, against the fake
// API server's chats (scripts/fake-multica/chat.mjs) and its chat-control.json switches.
function chatControl(value: Record<string, unknown> | null) {
  const path = join(dir, "chat-control.json");
  if (value) writeFileSync(path, JSON.stringify(value));
  else rmSync(path, { force: true });
}

async function until<T>(read: () => Promise<T>, done: (value: T) => boolean, ms = 5_000): Promise<T> {
  const end = Date.now() + ms;
  for (;;) {
    const value = await read();
    if (done(value) || Date.now() > end) return value;
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
}

test("chat: the list has each chat's agent, unread count, last message and whether a reply is coming", async () => {
  const chat = await import("./chat.ts");
  const { supported, chats } = await chat.listChats({});
  assert.equal(supported, true);
  assert.deepEqual(chats.map((item) => item.agentName), ["Docs Bot", "Reviewer", "Builder"]);
  const [docs, reviewer, builder] = chats;
  assert.equal(docs!.replying, true);
  assert.equal(docs!.lastMessage?.fromAgent, false);
  assert.equal(reviewer!.unread, 1);
  assert.equal(reviewer!.agentEmoji, "🔍");
  assert.equal(builder!.unread, 0);
  assert.ok(chats.every((item) => !item.archived && item.title));
  const open = await chat.getChat({ chatId: docs!.id });
  assert.equal(open.turn?.state, "running");
  assert.equal(open.messages.length, 1);
  const read = await chat.getChat({ chatId: builder!.id });
  assert.equal(read.turn, null);
  assert.deepEqual(read.messages.map((message) => message.fromAgent), [false, true, false, true]);
  assert.ok(read.messages.every((message) => !message.queued));
  assert.equal(read.messages[1]!.elapsedMs, 60_000);
  // The list costs one sessions call, one pending-tasks call and one agent list.
  const calls = readFileSync(process.env.FAKE_MULTICA_LOG!, "utf8");
  assert.match(calls, /api GET \/api\/chat\/pending-tasks/);
});

test("chat: start one, send, the agent's reply arrives; a message sent meanwhile queues behind it", async () => {
  const chat = await import("./chat.ts");
  chatControl({ replyMs: 600 });
  try {
    const agents = await handlers.getUsableAgents({});
    const started = await chat.createChat({ agentId: agents.find((agent) => agent.name === "Builder")!.id });
    assert.equal(started.title, "New chat");
    assert.equal(started.lastMessage, null);
    assert.ok((await chat.listChats({})).chats.some((item) => item.id === started.id));
    const first = await chat.sendChat({ chatId: started.id, content: "Which flags does the build take?", clientId: "chat-test-0001" });
    assert.equal(first.queued, false);
    const second = await chat.sendChat({ chatId: started.id, content: "And which are deprecated?", clientId: "chat-test-0002" });
    assert.equal(second.queued, true);
    const during = await chat.getChat({ chatId: started.id });
    assert.equal(during.turn?.state, "running");
    // The queued message is at the end, marked queued (Multica leaves it out of the messages).
    assert.deepEqual(during.messages.map((message) => [message.id, message.queued]), [[first.id, false], [second.id, true]]);
    // Multica names the chat from its first message as it is sent: 29 characters and "…" past 30.
    assert.equal(during.chat.title, "Which flags does the build ta…");
    const done = await until(() => chat.getChat({ chatId: started.id }), (view) => view.turn === null && view.messages.length === 4);
    // Message, reply, message, reply: the queued one moved to after the first reply.
    assert.deepEqual(done.messages.map((message) => (message.fromAgent ? "agent" : message.id)), [first.id, "agent", second.id, "agent"]);
    assert.ok(done.messages.every((message) => !message.queued));
    assert.match(done.messages[1]!.content, /Which flags does the build take/);
    const listed = (await chat.listChats({})).chats.find((item) => item.id === started.id)!;
    assert.equal(listed.unread, 2);
    assert.equal(listed.replying, false);
    // Like Multica, the single chat says 0 unread and no last message; the opened chat takes them from
    // the list.
    const { multicaApi } = await import("./api.ts");
    const single = (await multicaApi("GET", `/api/chat/sessions/${started.id}`)) as { unread_count: number; has_unread: boolean; last_message: unknown };
    assert.deepEqual([single.unread_count, single.has_unread, single.last_message], [0, false, null]);
    const opened = await chat.getChat({ chatId: started.id });
    assert.equal(opened.chat.unread, 2);
    assert.equal(opened.chat.lastMessage?.fromAgent, true);
    await chat.markChatRead({ chatId: started.id });
    assert.equal((await chat.listChats({})).chats.find((item) => item.id === started.id)!.unread, 0);
    // A failed turn comes back as a reply: the runtime's words as its content, Multica's reason code
    // in words.
    await chat.sendChat({ chatId: started.id, content: "Break please [fail]", clientId: "chat-test-0003" });
    // Wait for the reply itself: right after the send the turn may not have started yet, so "no turn"
    // alone can hold before it has failed.
    const failed = await until(() => chat.getChat({ chatId: started.id }), (view) => view.turn === null && view.messages.length === 6 && view.messages.at(-1)!.fromAgent);
    assert.equal(failed.messages.at(-1)!.failure, "the model provider's usage limit was reached");
    assert.match(failed.messages.at(-1)!.content, /usage limit/);
    // Archived: out of the list, in the archived one, and read only.
    await chat.archiveChat({ chatId: started.id, archived: true });
    assert.ok(!(await chat.listChats({})).chats.some((item) => item.id === started.id));
    assert.ok((await chat.listChats({ archived: true })).chats.some((item) => item.id === started.id && item.archived));
    await assert.rejects(chat.sendChat({ chatId: started.id, content: "Still there?", clientId: "chat-test-0004" }), /archived/);
    await chat.archiveChat({ chatId: started.id, archived: false });
    assert.ok((await chat.listChats({})).chats.some((item) => item.id === started.id));
  } finally {
    chatControl(null);
  }
});

test("chat: a message sent again under the same outbox id is posted once", async () => {
  const chat = await import("./chat.ts");
  const [target] = (await chat.listChats({})).chats.filter((item) => item.agentName === "Reviewer");
  const count = async () => (await chat.getChat({ chatId: target!.id })).messages.length;
  const before = await count();
  const first = await chat.sendChat({ chatId: target!.id, content: "Once only", clientId: "chat-once-0001" });
  const again = await chat.sendChat({ chatId: target!.id, content: "Once only", clientId: "chat-once-0001", retry: true });
  assert.equal(again.id, first.id);
  assert.equal(again.replayed, true);
  assert.equal(await count(), before + 1);
  // The key is a UUID derived from the outbox id, the same every time.
  assert.equal(chat.submissionId("chat-once-0001"), chat.submissionId("chat-once-0001"));
  assert.match(chat.submissionId("chat-once-0001"), /^[0-9a-f]{8}-[0-9a-f]{4}-5[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
  // The same id with other text is refused, not posted.
  await assert.rejects(chat.sendChat({ chatId: target!.id, content: "Different", clientId: "chat-once-0001", retry: true }), /different message/);
  assert.equal(await count(), before + 1);
});

test("chat: posted but reported failed, the retry returns that message; failed before, nothing was posted", async () => {
  const chat = await import("./chat.ts");
  const [target] = (await chat.listChats({})).chats.filter((item) => item.agentName === "Builder");
  const count = async () => (await chat.getChat({ chatId: target!.id })).messages.length;
  const before = await count();
  chatControl({ fail: "before", times: 1 });
  await assert.rejects(chat.sendChat({ chatId: target!.id, content: "Not yet", clientId: "chat-fail-0001" }), /fail before/);
  assert.equal(await count(), before);
  chatControl({ fail: "after", times: 1 });
  await assert.rejects(chat.sendChat({ chatId: target!.id, content: "Maybe", clientId: "chat-fail-0002" }));
  assert.equal(await count(), before + 1);
  const retried = await chat.sendChat({ chatId: target!.id, content: "Maybe", clientId: "chat-fail-0002", retry: true });
  assert.equal(retried.replayed, true);
  assert.equal(await count(), before + 1);
  chatControl({ delayMs: 400, times: 1 });
  const started = Date.now();
  await chat.sendChat({ chatId: target!.id, content: "Slowly", clientId: "chat-slow-0001" });
  assert.ok(Date.now() - started >= 400);
  chatControl(null);
});

test("chat: the watcher announces a chat whose reply landed, from one sessions call per poll", async () => {
  const { runMultica } = await import("./cli.ts");
  const { pollSnapshot } = await import("./watch/snapshot.ts");
  const { diffTopics } = await import("./watch/diff.ts");
  const chat = await import("./chat.ts");
  chatControl({ replyMs: 300 });
  try {
    const [target] = (await chat.listChats({})).chats.filter((item) => item.agentName === "Builder");
    const first = await pollSnapshot(runMultica, null);
    assert.ok(first.chats && target!.id in first.chats);
    await chat.sendChat({ chatId: target!.id, content: "Ping", clientId: "chat-watch-0001" });
    await new Promise((resolve) => setTimeout(resolve, 400));
    const second = await pollSnapshot(runMultica, first, first.polledAt + 10_000);
    assert.ok(diffTopics(first, second).includes(`chat:${target!.id}`));
    assert.ok(diffTopics(first, second).includes("chats"));
    // A failed chats call keeps the last list, so nothing is announced for it.
    const failing = await pollSnapshot(runMultica, second, second.polledAt + 10_000, (path) => (path.startsWith("/api/chat") ? Promise.reject(new Error("HTTP 404")) : import("./api.ts").then(({ multicaApi }) => multicaApi("GET", path))));
    assert.deepEqual(failing.chats, second.chats);
  } finally {
    chatControl(null);
  }
});

// Issue #134: Multica's event stream, against the fake's /ws (scripts/fake-multica/stream.mjs).
test("live stream: outside changes reach the ticket copy and the subscribers at once, once; drops, stalls and refusals fall back to polling and resync", async () => {
  const { spawnSync } = await import("node:child_process");
  const { startLive } = await import("./watch/live.ts");
  const hub = await import("./watch/hub.ts");
  const { pushHook } = await import("./watch/notify.ts");
  const { runMultica } = await import("./cli.ts");
  const { DEFAULT_CONNECTION, connectionKey } = await import("./connection.ts");
  const { DEFAULT_PUSH_KINDS } = await import("../shared/contracts.ts");
  const control = join(dir, "stream-control.json");
  const setControl = (value: object | null) => (value ? writeFileSync(control, JSON.stringify(value)) : rmSync(control, { force: true }));
  const cli = (...args: string[]) => {
    const result = spawnSync(join(fake, "multica"), args, { env: process.env, encoding: "utf8" });
    assert.equal(result.status, 0, result.stderr);
    return result.stdout;
  };
  const events: { at: number; topics: string[]; stream?: boolean; error?: string | null }[] = [];
  const stopListening = hub.listen(connectionKey(DEFAULT_CONNECTION), (event) => void events.push({ at: Date.now(), ...event }));
  const until = async (what: string, check: () => boolean, ms = 8_000) => {
    const end = Date.now() + ms;
    while (!check()) {
      if (Date.now() > end) throw new Error(`timed out waiting for ${what}`);
      await new Promise((done) => setTimeout(done, 20));
    }
  };
  const topicAfter = (topic: string, since: number) => events.filter((event) => event.at >= since && event.topics.includes(topic));
  const streamState = () => [...events].reverse().find((event) => event.stream !== undefined)?.stream;
  const pushes: string[] = [];
  const pushServer = {
    registerSettings: () => ({ read: async () => ({ status: "ready", values: { enabled: true, onlyNeedsMe: false, kinds: DEFAULT_PUSH_KINDS } }) }),
    notifications: { send: async (message: { key: string }) => (pushes.push(message.key), { status: "sent" }) },
  } as unknown as Parameters<typeof pushHook>[0];
  const server = { handle() {} } as unknown as Parameters<typeof startLive>[0];
  const all = { list: async () => [DEFAULT_CONNECTION], resolve: async () => DEFAULT_CONNECTION, subscribe: () => () => {} };
  setControl(null);
  const stop = startLive(server, all, [pushHook(pushServer, runMultica)], {
    watcher: { fastMs: 1_000, slowMs: 1_000, streamFastMs: 60_000, streamSlowMs: 60_000 },
    stream: { pingMs: 300, deadMs: 300, firstRetryMs: 100, maxRetryMs: 300 },
  });
  try {
    await until("the stream", () => streamState() === true);
    // The board loads the ticket copy once; from then on the stream keeps it current.
    const board = await handlers.getIssues({ projectIds: null });
    const ticket = board.find((issue) => issue.identifier === "LUM-7")!;
    assert.notEqual(ticket.statusCategory, "in_review");
    const listCalls = () => readFileSync(join(dir, "calls.log"), "utf8").split("\n").filter((line) => / api GET \/api\/issues\?limit=100&offset=0$/.test(line)).length;
    const lists = listCalls();

    // A status change made elsewhere (the CLI): its topics within a second, the board from memory.
    let t0 = Date.now();
    cli("issue", "status", "LUM-7", "in_review");
    await until("the status topic", () => topicAfter(`issue:${ticket.id}`, t0).length > 0);
    assert.ok(topicAfter(`issue:${ticket.id}`, t0)[0]!.at - t0 < 1_000);
    assert.ok(topicAfter("issues", t0).length > 0);
    assert.equal((await handlers.getIssues({ projectIds: null })).find((issue) => issue.id === ticket.id)?.statusCategory, "in_review");
    assert.equal(listCalls(), lists, "no full list: the row came from the stream");

    // A new ticket and a comment, each announced once even when every frame comes twice.
    setControl({ duplicate: true });
    await new Promise((done) => setTimeout(done, 100));
    t0 = Date.now();
    cli("issue", "comment", "add", "LUM-7", "--content", "From the stream test");
    const created = JSON.parse(cli("issue", "create", "--title", "Stream-made ticket", "--output", "json")) as { id: string };
    await until("the new ticket", () => topicAfter(`issue:${created.id}`, t0).length > 0);
    await new Promise((done) => setTimeout(done, 400));
    assert.equal(topicAfter(`issue:${ticket.id}`, t0).length, 1, "the comment once");
    assert.equal(topicAfter(`issue:${created.id}`, t0).length, 1, "the new ticket once");
    assert.ok((await handlers.getIssues({ projectIds: null })).some((issue) => issue.id === created.id));
    // Replayed frames change nothing.
    t0 = Date.now();
    setControl({ replay: 10 });
    await new Promise((done) => setTimeout(done, 500));
    assert.equal(events.filter((event) => event.at >= t0 && event.topics.length > 0).length, 0, "a replay announces nothing");

    // An agent run (scripted): queued, working, its reply in the inbox; pushed once.
    setControl({ runMs: 400 });
    await new Promise((done) => setTimeout(done, 100));
    const agentTicket = board.find((issue) => issue.identifier === "LUM-16")!;
    t0 = Date.now();
    cli("issue", "comment", "add", "LUM-16", "--content", "Please take a look");
    await until("the run starting", () => topicAfter("runs", t0).length > 0);
    await until("the reply in the inbox", () => topicAfter("inbox", t0).length > 0 && pushes.length > 0, 5_000);
    assert.ok(topicAfter(`issue:${agentTicket.id}`, t0).length > 0);
    const pushedFirst = [...pushes];
    assert.equal(pushedFirst.length, 1);

    // Silent: given up within ping + dead time; the 1 s poll takes over and still pushes nothing twice.
    setControl({ stall: true });
    await until("the stream down", () => streamState() === false, 3_000);
    t0 = Date.now();
    cli("issue", "status", "LUM-7", "todo");
    await until("the poll seeing the change", () => topicAfter(`issue:${ticket.id}`, t0).length > 0, 4_000);
    setControl(null);
    await until("the stream back", () => streamState() === true, 4_000);
    assert.deepEqual(pushes, pushedFirst, "the poll didn't push the reply again");

    // Refused and dropped: polling; a change while it is down is caught; back up when allowed.
    setControl({ drop: true, refuse: true });
    await until("the stream down", () => streamState() === false, 3_000);
    t0 = Date.now();
    cli("issue", "status", "LUM-7", "in_progress");
    await until("the poll seeing the change", () => topicAfter(`issue:${ticket.id}`, t0).length > 0, 4_000);
    setControl(null);
    await until("the stream back", () => streamState() === true, 4_000);
    t0 = Date.now();
    cli("issue", "status", "LUM-7", "todo");
    await until("the stream's topic", () => topicAfter(`issue:${ticket.id}`, t0).length > 0);
    assert.ok(topicAfter(`issue:${ticket.id}`, t0)[0]!.at - t0 < 1_000);
  } finally {
    setControl(null);
    stop();
    stopListening();
  }
});

test("connections: the default connection is named after its workspace", async () => {
  const { defaultWorkspaceName, resetDefaultWorkspaceName } = await import("./default-name.ts");
  resetDefaultWorkspaceName();
  assert.equal(await defaultWorkspaceName(), "Lumen");
  // A second look inside the minute doesn't ask the CLI again.
  const before = readFileSync(join(dir, "calls.log"), "utf8").split("\n").length;
  assert.equal(await defaultWorkspaceName(), "Lumen");
  assert.equal(readFileSync(join(dir, "calls.log"), "utf8").split("\n").length, before);
});

// SWE-1658: images from the composers, staged on the host, then sent with a comment or chat message.
const PNG = "iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAIAAAD91JpzAAAAFklEQVR4nGNgYPj/n4GBgYGB4f9/BgAh+QP9ZQlIRAAAAABJRU5ErkJggg==";

function uploadControl(value: object | null) {
  const path = join(dir, "upload-control.json");
  if (value) writeFileSync(path, JSON.stringify(value));
  else rmSync(path, { force: true });
}

test("images: staged on the host, attached to a comment once, image-only comments place them", async () => {
  const { stageFile } = await import("./uploads.ts");
  const ticket = await handlers.getIssue({ id: "LUM-12" });
  const shot = await stageFile({ name: "screen shot.png", contentType: "image/png", data: PNG });
  assert.equal(shot.contentType, "image/png");
  assert.deepEqual([shot.width, shot.height], [2, 2]);
  const posted = await handlers.addComment({ issueId: ticket.id, content: "See the screenshot", parentId: null, clientId: "outbox-image-1", files: [shot.id] });
  const comment = (await handlers.getComments({ issueId: ticket.id })).threads.find((thread) => thread.root.id === posted.id)!.root;
  assert.equal(comment.content, "See the screenshot");
  assert.deepEqual(comment.files?.map((file) => [file.name, file.contentType, file.width]), [["screen shot.png", "image/png", 2]]);
  assert.match(readFileSync(process.env.FAKE_MULTICA_LOG!, "utf8"), /comment add \S+ --content-stdin --attachment \.\/screen shot\.png --idempotency-key paseo-outbox-image-1/);
  // The bytes the plugin downloads are the ones staged.
  const { downloadAttachment } = await import("./api.ts");
  assert.equal(Buffer.from(await downloadAttachment(comment.files![0]!.id)).toString("base64"), PNG);
  // Sent: the host's copy is gone; a retry of the same entry returns the comment and uploads nothing.
  const again = await handlers.addComment({ issueId: ticket.id, content: "See the screenshot", parentId: null, clientId: "outbox-image-1", retry: true });
  assert.equal(again.replayed, true);
  // Image only, two with one name: both placed in the text under unique names.
  const [a, b] = [await stageFile({ name: "image.png", contentType: "image/png", data: PNG }), await stageFile({ name: "image.png", contentType: "image/png", data: PNG })];
  const only = await handlers.addComment({ issueId: ticket.id, content: "", parentId: null, clientId: "outbox-image-2", files: [a.id, b.id] });
  const placed = (await handlers.getComments({ issueId: ticket.id })).threads.find((thread) => thread.root.id === only.id)!.root;
  assert.deepEqual(placed.files?.map((file) => file.name), ["image.png", "image-2.png"]);
  assert.equal(placed.content.match(/!\[image(-2)?\.png\]\(\/api\/attachments\/[\w-]+\/download\)/g)?.length, 2);
  // An upload that fails posts nothing; the staged copy stays for Retry.
  const later = await stageFile({ name: "later.png", contentType: "image/png", data: PNG });
  uploadControl({ fail: true, times: 1 });
  const before = (await handlers.getComments({ issueId: ticket.id })).threads.length;
  await assert.rejects(handlers.addComment({ issueId: ticket.id, content: "Retry me", parentId: null, clientId: "outbox-image-3", files: [later.id] }), /upload failed/);
  assert.equal((await handlers.getComments({ issueId: ticket.id })).threads.length, before);
  const retried = await handlers.addComment({ issueId: ticket.id, content: "Retry me", parentId: null, clientId: "outbox-image-3", files: [later.id], retry: true });
  assert.equal(retried.replayed, false);
  assert.equal((await handlers.getComments({ issueId: ticket.id })).threads.filter((thread) => thread.root.content === "Retry me").length, 1);
  await assert.rejects(handlers.addComment({ issueId: ticket.id, content: "Gone", parentId: null, clientId: "outbox-image-4", files: [shot.id] }), /no longer on this host/);
});

// Review of PR #202: the outbox's real retry carries the same files; the first answer was lost.
test("images: a comment's retry after a lost answer returns the first comment, even with its copies gone", async () => {
  const { stageFile } = await import("./uploads.ts");
  const ticket = await handlers.getIssue({ id: "LUM-12" });
  const shot = await stageFile({ name: "lost.png", contentType: "image/png", data: PNG });
  const entry = { issueId: ticket.id, content: "Answer lost", parentId: null, clientId: "outbox-image-lost", files: [shot.id] };
  const first = await handlers.addComment(entry);
  const posts = () => (readFileSync(process.env.FAKE_MULTICA_LOG!, "utf8").match(/comment add \S+ --content-stdin --attachment \.\/lost\.png/g) ?? []).length;
  const before = posts();
  // Twice, as after a reload mid-send.
  for (let attempt = 0; attempt < 2; attempt++) {
    const again = await handlers.addComment({ ...entry, retry: true });
    assert.deepEqual(again, { id: first.id, replayed: true });
  }
  assert.equal(posts(), before);
  const shown = (await handlers.getComments({ issueId: ticket.id })).threads.filter((thread) => thread.root.content === "Answer lost");
  assert.equal(shown.length, 1);
  assert.deepEqual(shown[0]!.root.files?.map((file) => file.name), ["lost.png"]);
});

test("images: a file staged on one connection can't be read, sent or removed on another", async () => {
  const { stageFile, readStaged, forgetStaged, agentImages } = await import("./uploads.ts");
  const { withConnection, DEFAULT_CONNECTION } = await import("./connection.ts");
  const ticket = await handlers.getIssue({ id: "LUM-12" });
  const shot = await stageFile({ name: "mine.png", contentType: "image/png", data: PNG });
  const ops = { ...DEFAULT_CONNECTION, id: "ops", profile: "ops" };
  await withConnection(ops, async () => {
    await assert.rejects(handlers.addComment({ issueId: ticket.id, content: "Not yours", parentId: null, clientId: "outbox-image-other", files: [shot.id] }), /another connection/);
    await assert.rejects(readStaged(shot.id), /another connection/);
    await assert.rejects(agentImages([shot.id]), /another connection/);
    await forgetStaged([shot.id]);
  });
  // Still here for the connection it was staged on.
  assert.equal(Buffer.from((await readStaged(shot.id)).bytes).toString("base64"), PNG);
  // A local (Paseo) connection is another connection too.
  await withConnection({ ...DEFAULT_CONNECTION, type: "paseo" }, () => assert.rejects(readStaged(shot.id), /another connection/));
});

test("images: a chat message uploads its images once and carries them; image-only places them", async () => {
  const chat = await import("./chat.ts");
  const { stageFile } = await import("./uploads.ts");
  const [target] = (await chat.listChats({})).chats.filter((item) => item.agentName === "Builder");
  const shot = await stageFile({ name: "chart.png", contentType: "image/png", data: PNG });
  const uploadCount = () => (readFileSync(process.env.FAKE_MULTICA_LOG!, "utf8").match(/api POST \/api\/upload-file/g) ?? []).length;
  const start = uploadCount();
  chatControl({ fail: "after", times: 1 });
  await assert.rejects(chat.sendChat({ chatId: target!.id, content: "What's this?", clientId: "chat-image-0001", files: [shot.id] }));
  chatControl(null);
  const retried = await chat.sendChat({ chatId: target!.id, content: "What's this?", clientId: "chat-image-0001", files: [shot.id], retry: true });
  assert.equal(retried.replayed, true);
  const messages = (await chat.getChat({ chatId: target!.id })).messages;
  assert.equal(messages.filter((message) => message.content === "What's this?").length, 1);
  const bound = (content: string) => (JSON.parse(readFileSync(process.env.FAKE_MULTICA_STATE!, "utf8")) as { chatMessages: { content: string; attachments?: { filename: string }[] }[] }).chatMessages.filter((message) => message.content === content).map((message) => message.attachments?.map((file) => file.filename));
  assert.deepEqual(bound("What's this?"), [["chart.png"]]);
  // One upload for the two attempts.
  assert.equal(uploadCount(), start + 1);
  const only = await stageFile({ name: "only.png", contentType: "image/png", data: PNG });
  await chat.sendChat({ chatId: target!.id, content: " ", clientId: "chat-image-0002", files: [only.id] });
  assert.equal(uploadCount(), start + 2);
  const last = (await chat.getChat({ chatId: target!.id })).messages.filter((message) => !message.fromAgent).at(-1)!;
  assert.match(last.content, /^!\[only\.png\]\(\/api\/attachments\/[\w-]+\/download\)$/);
  // Queued behind the reply in flight, Multica lists it without its files until its turn; they are
  // bound to it all the same.
  assert.deepEqual(bound(last.content), [["only.png"]]);
  // Its answer lost after it went through: the retry, with the same files, is the same message.
  // Count only the member's messages: the scripted agent's replies land on the clock (chat.mjs), so
  // one can arrive between these two reads on a slow run without anything being sent twice.
  const sent = async () => (await chat.getChat({ chatId: target!.id })).messages.filter((message) => !message.fromAgent).length;
  const posted = await sent();
  const again = await chat.sendChat({ chatId: target!.id, content: " ", clientId: "chat-image-0002", files: [only.id], retry: true });
  assert.equal(again.replayed, true);
  assert.equal(uploadCount(), start + 2);
  assert.equal(await sent(), posted);
});

test("ticket comment windows reach recent and older comments without a complete read", async () => {
  const { id: issueId } = await handlers.createIssue({ title: "Comment paging fixture", description: "", projectId: null });
  const statePath = join(dir, "state.json");
  const state = JSON.parse(readFileSync(statePath, "utf8"));
  const row = (index: number, parentId: string | null) => ({
    id: `71000000-0000-4000-8000-${String(index).padStart(12, "0")}`,
    issue_id: issueId,
    parent_id: parentId,
    author_type: "member",
    author_id: state.me,
    created_at: new Date(Date.UTC(2026, 0, 1, 0, index)).toISOString(),
    content: `Comment ${index} ${"full text ".repeat(30)}`,
  });
  const roots = Array.from({ length: 27 }, (_, index) => row(index, null));
  const replies = Array.from({ length: 35 }, (_, index) => row(index + 27, roots[0]!.id));
  // A page boundary splits these two replies. Their JSON timestamps are equal
  // and their UUID order is the reverse of their actual timestamp order.
  const olderAtBoundary = replies[18]!;
  const newerAtBoundary = replies[19]!;
  olderAtBoundary.created_at = newerAtBoundary.created_at.replace(".000Z", ".234567Z");
  newerAtBoundary.created_at = newerAtBoundary.created_at.replace(".000Z", ".789123Z");
  [olderAtBoundary.id, newerAtBoundary.id] = [newerAtBoundary.id, olderAtBoundary.id];
  state.comments.push(...roots, ...replies);
  writeFileSync(statePath, JSON.stringify(state));
  const log = join(dir, "calls.log");
  const offset = readFileSync(log, "utf8").length;

  const latest = await handlers.getCommentPage({ issueId, order: "latest", cursor: null });
  assert.equal(latest.threads.length, 12);
  assert.equal(latest.threads[0]?.root.id, roots[0]?.id, "a fresh reply promotes an old thread");
  assert.equal(latest.threads[0]?.root.content, roots[0]?.content, "summary previews never become comment bodies");
  assert.deepEqual(latest.threads[0]?.replies.map((reply) => reply.id), replies.slice(-16).map((reply) => reply.id));

  const cursor = latest.threads[0]?.olderReplies;
  assert.deepEqual(cursor, { at: newerAtBoundary.created_at, id: newerAtBoundary.id });
  assert.ok(cursor);
  const before = await handlers.getCommentReplies({ issueId, rootId: roots[0]!.id, before: cursor });
  assert.deepEqual(before.replies.map((reply) => reply.id), replies.slice(3, -16).map((reply) => reply.id));
  assert.equal(before.replies.at(-1)?.createdAt, latest.threads[0]?.replies[0]?.createdAt);
  assert.ok(before.next);
  const firstReplies = await handlers.getCommentReplies({ issueId, rootId: roots[0]!.id, before: before.next });
  assert.deepEqual(firstReplies.replies.map((reply) => reply.id), replies.slice(0, 3).map((reply) => reply.id));
  assert.equal(firstReplies.next, undefined);

  assert.ok(latest.next);
  const older = await handlers.getCommentPage({ issueId, order: "latest", cursor: latest.next });
  assert.ok(older.next);
  const oldest = await handlers.getCommentPage({ issueId, order: "latest", cursor: older.next });
  assert.equal(oldest.next, undefined);
  assert.deepEqual([...latest.threads, ...older.threads, ...oldest.threads].map((thread) => thread.root.id),
    [roots[0]!, ...roots.slice(1).reverse()].map((root) => root.id));
  const start = await handlers.getCommentPage({ issueId, order: "oldest", cursor: null });
  assert.deepEqual(start.threads.map((thread) => thread.root.id), roots.slice(0, 12).map((root) => root.id));

  const calls = readFileSync(log, "utf8").slice(offset).split("\n")
    .filter((line) => line.includes(`issue comment list ${issueId}`));
  assert.ok(calls.length > 0);
  assert.ok(calls.every((line) => line.includes("--roots-only --summary") || line.includes("--tail 16")));
});
