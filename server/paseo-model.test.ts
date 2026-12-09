import assert from "node:assert/strict";
import { test } from "node:test";
import { AGENTS, PROJECTS, TIMELINES, WORKSPACES } from "./paseo-fixtures.ts";
import type { LocalAgent, LocalWorkspace, TimelineEntry } from "./paseo-api.ts";
import * as model from "./paseo-model.ts";
import {
  assignKeys,
  deriveStatus,
  encodeId,
  labelOf,
  mainAgent,
  messageCommentId,
  noteThreads,
  notesOf,
  matchTicket,
  parseRunId,
  prefixCandidates,
  queuedRunId,
  runId,
  splitTurns,
  ticketMeta,
  toCard,
  toRunEntries,
  toThread,
  toTranscript,
  turnStatus,
} from "./paseo-model.ts";
import { recordId } from "../shared/contracts.ts";

const [retry, dark, router, exportTicket] = WORKSPACES as [LocalWorkspace, LocalWorkspace, LocalWorkspace, LocalWorkspace];
const [finished, running] = AGENTS as [LocalAgent, LocalAgent];

test("ids: Paseo ids become record ids, and a run id names its agent and turn", () => {
  assert.equal(encodeId("wks_0e2c92c63b390221"), "wks-0e2c92c63b390221");
  assert.equal(encodeId("_odd"), "x-odd");
  for (const id of [encodeId(retry.id), encodeId(PROJECTS[0]!.projectId), runId(finished.id, 4)]) assert.ok(recordId.safeParse(id).success, id);
  assert.deepEqual(parseRunId(runId(finished.id, 4)), { agent: finished.id, seq: 4, queued: false });
  assert.equal(parseRunId("nope"), null);
});

test("ticket metadata: only known values under the plugin's key are read", () => {
  assert.deepEqual(ticketMeta(retry), { key: "LW-1", priority: "high", description: "Checkout gives up after 5 s." });
  assert.deepEqual(ticketMeta({ metadata: { "multica.ticket": { key: "not a key", priority: "huge", status: "nope", description: "  " } } }), {});
  assert.deepEqual(ticketMeta({ metadata: { "multica.ticket": "text" } }), {});
  assert.deepEqual(ticketMeta({}), {});
});

test("keys: prefixes from the project name, stable numbers, no prefix shared by two projects", () => {
  assert.deepEqual(prefixCandidates("lumen-web").slice(0, 3), ["LW", "LUM", "LUME"]);
  assert.equal(prefixCandidates("checkout")[0], "CHE");
  assert.equal(prefixCandidates("statusPage")[0], "SP");
  assert.equal(prefixCandidates("--")[0], "TIX");
  // LW-1 exists; the other lumen-web tickets go on from it, oldest first; status-api gets its own prefix.
  const keys = assignKeys(WORKSPACES);
  assert.equal(keys.has(retry.id), false);
  assert.equal(keys.get(dark.id), "LW-2");
  assert.equal(keys.get(router.id), "LW-3");
  assert.equal(keys.get(exportTicket.id), "SA-1");
  // Same answer every time, so two boards loading at once hand out the same keys.
  assert.deepEqual(assignKeys(WORKSPACES), keys);
  // A project whose first choice is taken (here "lumen-worker", also LW) takes the next one.
  const worker = { ...router, id: "wks_cccc000000000001", projectId: "prj_other", projectDisplayName: "lumen-worker", metadata: {} };
  assert.equal(assignKeys([retry, worker]).get(worker.id), "LUM-1");
  // A key once given is kept even when the project is renamed.
  const renamed = { ...retry, projectDisplayName: "storefront" };
  assert.equal(assignKeys([renamed, { ...dark, projectDisplayName: "storefront" }]).get(dark.id), "LW-2");
});

test("status: by hand, then archived or merged, then the agents", () => {
  assert.equal(deriveStatus(exportTicket, []).key, "backlog");
  assert.equal(deriveStatus(router, []).key, "todo");
  assert.equal(deriveStatus(dark, [running]).key, "in_progress");
  assert.equal(deriveStatus(retry, [finished]).key, "in_review");
  assert.equal(deriveStatus(retry, [finished, running]).key, "in_progress");
  assert.equal(deriveStatus(router, [{ ...finished, lastUserMessageAt: null }]).key, "todo");
  assert.equal(deriveStatus({ ...router, archivingAt: "2026-03-04T00:00:00.000Z" }, [running]).key, "done");
  assert.equal(deriveStatus({ ...router, githubRuntime: { pullRequest: { url: "https://github.com/o/r/pull/1", state: "MERGED", isMerged: true } } }, [finished]).key, "done");
  assert.equal(deriveStatus({ ...dark, metadata: { "multica.ticket": { status: "blocked" } } }, [running]).key, "blocked");
});

test("card: key, fields from metadata, the main agent as assignee, the running agent as activity", () => {
  const card = toCard(dark, { key: "LW-2", agents: [running], providerLabels: new Map([["fake-agent", "Fake agent"]]), projects: new Map(PROJECTS.map((p) => [p.projectId, p])) });
  assert.equal(card.id, "wks-aaaa000000000002");
  assert.equal(card.identifier, "LW-2");
  assert.equal(card.statusCategory, "in_progress");
  assert.equal(card.statusName, "In Progress");
  assert.equal(card.priority, "none");
  assert.equal(card.assigneeName, "Fake agent");
  assert.equal(card.assigneeType, "agent");
  assert.deepEqual(card.activity, { state: "running", agentId: "fake-agent", agentName: "Fake agent" });
  assert.equal(card.projectName, "lumen-web");
  assert.equal(card.projectId, "prj-0a1b2c3d4e5f6071");
  assert.deepEqual(card.labels?.map((label) => label.name), ["feature", "design"]);
  const unassigned = toCard(router, { key: "LW-3", agents: [], providerLabels: new Map(), projects: new Map() });
  assert.equal(unassigned.assigneeName, null);
  assert.equal(unassigned.activity, undefined);
  assert.equal(mainAgent([running, finished]), finished);
});

test("labels: a steady id and colour per name", () => {
  assert.deepEqual(labelOf("tech debt"), labelOf("tech debt"));
  assert.equal(labelOf("tech debt").id, "label-tech-debt");
  assert.match(labelOf("bug").color, /^#[0-9a-f]{6}$/);
});

test("turns: split at each prompt; Paseo's error note stays with its turn", () => {
  const entries: TimelineEntry[] = [
    { item: { type: "user_message", text: "Run the suite" }, timestamp: "t1", seqStart: 1, turnId: "turn-1" },
    { item: { type: "tool_call", name: "shell", status: "failed", detail: { type: "shell", command: "npm test", output: "1 failing" } }, timestamp: "t2", seqStart: 2, turnId: "turn-1" },
    { item: { type: "assistant_message", text: "[System Error] 3 tests failed" }, timestamp: "t3", seqStart: 3 },
    { item: { type: "user_message", text: "Watch it" }, timestamp: "t4", seqStart: 4, turnId: "turn-2" },
    { item: { type: "tool_call", name: "shell", status: "running", detail: { type: "shell", command: "npm run watch" } }, timestamp: "t5", seqStart: 5, turnId: "turn-2" },
  ];
  const turns = splitTurns(entries);
  assert.deepEqual(turns.map((turn) => turn.entries.length), [3, 2]);
  const idle = { status: "idle", activeTurn: null };
  assert.equal(turnStatus(turns[0]!, idle, false), "failed");
  // Stopped before it answered.
  assert.equal(turnStatus(turns[1]!, idle, true), "cancelled");
  assert.equal(turnStatus(turns[1]!, { status: "running", activeTurn: { turnId: "turn-2", startedAt: null } }, true), "running");
  assert.equal(turnStatus(splitTurns(TIMELINES[finished.id]!)[0]!, idle, false), "completed");
  // A new turn id starts a turn even without a prompt.
  assert.equal(splitTurns([{ ...entries[0]! }, { item: { type: "assistant_message", text: "a" }, timestamp: "t", seqStart: 2, turnId: "turn-9" }]).length, 2);
});

test("thread: prompts and each turn's final answer, error notes without their prefix", () => {
  const thread = toThread(finished, splitTurns(TIMELINES[finished.id]!), "Fake agent")!;
  assert.equal(thread.root.content, "Retry slow payment calls twice.");
  assert.equal(thread.root.authorIsAgent, false);
  assert.deepEqual(
    thread.replies.map((reply) => [reply.authorName, reply.content]),
    [
      ["Fake agent", "Checkout now retries twice."],
      ["You", "Also cover a 429."],
      ["Fake agent", "A 429 waits for Retry-After."],
    ],
  );
  for (const comment of [thread.root, ...thread.replies]) assert.ok(recordId.safeParse(comment.id).success, comment.id);
  assert.equal(toThread(finished, [], "Fake agent"), null);
  const failed = toThread(finished, splitTurns([
    { item: { type: "user_message", text: "Go" }, timestamp: "t1", seqStart: 1 },
    { item: { type: "assistant_message", text: "[System Error] boom" }, timestamp: "t2", seqStart: 2 },
  ]), "Fake agent")!;
  assert.equal(failed.replies[0]?.content, "boom");
});

test("runs: one per turn with trigger, times, live step and the prompt that started it", () => {
  const runs = toRunEntries(finished, splitTurns(TIMELINES[finished.id]!), "Fake agent");
  assert.deepEqual(runs.map((run) => [run.status, run.trigger]), [["completed", "Initial run"], ["completed", "Comment by You"]]);
  assert.equal(runs[1]!.startedAt, "2026-03-02T09:04:00.000Z");
  assert.equal(runs[1]!.completedAt, "2026-03-02T09:04:40.000Z");
  assert.equal(runs[1]!.triggerCommentId, toThread(finished, splitTurns(TIMELINES[finished.id]!), "x")!.replies[1]!.id);
  const live = toRunEntries(running, splitTurns(TIMELINES[running.id]!), "Fake agent");
  assert.equal(live[0]!.status, "running");
  assert.equal(live[0]!.completedAt, null);
  assert.equal(live[0]!.latestStep, "npm run storybook");
});

test("transcript: text, tool calls and their output", () => {
  const [first, second] = splitTurns(TIMELINES[finished.id]!);
  assert.deepEqual(toTranscript(first!), [
    { seq: 2, kind: "tool", tool: "shell", text: "npm test -- checkout" },
    { seq: 2.5, kind: "result", tool: "shell", text: "12 passing" },
    { seq: 3, kind: "text", tool: null, text: "Checkout now retries twice." },
  ]);
  assert.deepEqual(toTranscript(second!).map((entry) => entry.text), ["Look for the Retry-After header.", "A 429 waits for Retry-After."]);
});

test("search: title, key or number, then description, then the conversation", () => {
  const doc = { workspace: retry, key: "LW-1", comments: ["Also cover a 429 from the payment service."] };
  assert.equal(matchTicket(doc, "timeouts")?.source, "title");
  assert.equal(matchTicket(doc, "lw-1")?.source, "title");
  assert.equal(matchTicket(doc, "1")?.source, "title");
  assert.deepEqual(matchTicket(doc, "gives up"), { source: "description", snippet: "Checkout gives up after 5 s." });
  assert.equal(matchTicket(doc, "429")?.source, "comment");
  assert.equal(matchTicket(doc, "nothing like it"), null);
});

const at = (minute: number) => `2026-03-02T10:${String(minute).padStart(2, "0")}:00.000Z`;
const line = (seq: number, turnId: string, item: TimelineEntry["item"]): TimelineEntry => ({ item, timestamp: at(seq), seqStart: seq, seqEnd: seq, turnId });

test("queued comments: several delivered together are one run, and each keeps its own comment id", () => {
  const entries = [
    line(1, "turn-1", { type: "user_message", text: "Start" }),
    line(2, "turn-1", { type: "assistant_message", text: "Started." }),
    line(3, "turn-2", { type: "user_message", text: "One", messageId: "paseo-client-1" }),
    line(4, "turn-2", { type: "user_message", text: "Two", messageId: "paseo-client-2" }),
    line(5, "turn-2", { type: "assistant_message", text: "Did both." }),
  ];
  const turns = splitTurns(entries);
  assert.equal(turns.length, 2);
  const idle = { ...finished, status: "idle", activeTurn: null } as LocalAgent;
  const thread = toThread(idle, turns, "Fake agent")!;
  assert.deepEqual([thread.root.content, ...thread.replies.map((reply) => reply.content)], ["Start", "Started.", "One", "Two", "Did both."]);
  assert.equal(thread.replies[1]!.id, messageCommentId(idle.id, "paseo-client-1"));
  const runs = toRunEntries(idle, turns, "Fake agent");
  assert.equal(runs.length, 2);
  // The newest prompt names a merged run.
  assert.equal(runs[1]!.triggerCommentId, messageCommentId(idle.id, "paseo-client-2"));
});

test("queued comments: still waiting, each is a queued run and a comment, once", () => {
  const turns = splitTurns(TIMELINES[running.id]!);
  const queued = [
    { id: "paseo-client-a", seq: 1, enqueuedAt: at(5), text: "First" },
    { id: "paseo-client-b", seq: 2, enqueuedAt: at(6), text: "Second" },
  ];
  const runs = toRunEntries(running, turns, "Fake agent", queued);
  assert.deepEqual(runs.map((run) => run.status), ["running", "queued", "queued"]);
  assert.equal(runs[1]!.id, queuedRunId(running.id, 1));
  assert.deepEqual(parseRunId(runs[1]!.id), { agent: encodeId(running.id), seq: 1, queued: true });
  const thread = toThread(running, turns, "Fake agent", queued)!;
  assert.deepEqual(thread.replies.map((reply) => reply.content), ["First", "Second"]);
  assert.equal(thread.replies[0]!.id, messageCommentId(running.id, "paseo-client-a"));
});

test("notes: kept in metadata, threaded by reply, by you or by an agent", () => {
  const notes = notesOf({
    notes: [
      { id: "note-1", text: "Root", at: at(1), parentId: null },
      { id: "note-2", text: "Reply", at: at(2), parentId: "note-1" },
      { id: "note-3", text: "From the agent", at: at(3), parentId: null, author: "Fake agent" },
      { id: 4, text: "broken" },
    ],
  });
  assert.equal(notes.length, 3);
  const threads = noteThreads(notes);
  assert.deepEqual(threads.map((thread) => [thread.root.content, thread.root.authorName, thread.replies.length]), [
    ["Root", "You", 1],
    ["From the agent", "Fake agent", 0],
  ]);
  assert.equal(threads[1]!.root.authorIsAgent, true);
  assert.deepEqual(notesOf({ notes: "x" }), []);
});

test("the assignee picks the ticket's agent; none means none", () => {
  const second = { ...finished, id: "33333333-3333-4333-8333-333333333333", createdAt: "2026-03-03T09:00:00.000Z" };
  assert.equal(mainAgent([finished, second], second.id), second);
  assert.equal(mainAgent([finished, second], "none"), null);
});

test("assignee choices: each model of each available provider, grouped, default first; ids split back", () => {
  const providers = [
    { provider: "zeta", label: "Zeta", available: true, models: [] },
    { provider: "claude", label: "Claude", available: true, models: [{ id: "haiku", label: "Haiku" }, { id: "opus", label: "Opus", isDefault: true }] },
    { provider: "off", label: "Off", available: false, models: [{ id: "x" }] },
    { provider: "router", label: "Router", available: true, models: [{ id: "vendor/model-a" }] },
  ];
  assert.deepEqual(model.agentChoices(providers), [
    { id: "claude/opus", name: "Opus", group: "Claude" },
    { id: "claude/haiku", name: "Haiku", group: "Claude" },
    { id: "router/vendor/model-a", name: "vendor/model-a", group: "Router" },
    { id: "zeta", name: "Zeta" },
  ]);
  assert.deepEqual(model.splitChoice("router/vendor/model-a", providers), { provider: "router", model: "vendor/model-a" });
  assert.deepEqual(model.splitChoice("claude", providers), { provider: "claude", model: null });
  assert.equal(model.providerName("claude/opus", new Map([["claude", "Claude"]])), "Claude");
  assert.equal(model.assigneeIdOf({ provider: "claude", model: "opus" }), "claude/opus");
  assert.equal(model.assigneeIdOf({ provider: "claude", model: null }), "claude");
});

test("waiting (issue #96): a pending permission makes the ticket wait on you, still In Progress", () => {
  const labels = new Map([["fake-agent", "Fake agent"]]);
  const projects = new Map(PROJECTS.map((p) => [p.projectId, p]));
  const permission = { id: "permission-1", name: "shell", title: "Run ./scripts/rotate-keys" };
  // Paseo keeps the agent running while it asks; an idle-looking agent with a request waits too.
  const asking = { ...running, pendingPermissions: [permission] };
  const askingIdle = { ...finished, status: "idle", activeTurn: null, pendingPermissions: [permission] };
  assert.equal(model.agentActivityState(asking), "waiting");
  assert.equal(model.agentActivityState(askingIdle), "waiting");
  assert.equal(model.agentActivityState(running), "running");
  assert.equal(model.agentActivityState({ ...running, status: "initializing", activeTurn: null }), "queued");
  assert.equal(model.agentActivityState(finished), null);
  assert.equal(model.agentActivityState({ ...running, pendingPermissions: [] }), "running");
  for (const agent of [asking, askingIdle]) {
    const card = toCard(dark, { key: "LW-2", agents: [agent], providerLabels: labels, projects });
    assert.deepEqual(card.activity, { state: "waiting", agentId: "fake-agent", agentName: "Fake agent" });
    assert.equal(card.active, true);
    assert.equal(card.statusKey, "in_progress");
  }
  // Waiting wins over another agent working on the same ticket, whichever is newer.
  assert.equal(toCard(dark, { key: "LW-2", agents: [asking, { ...running, id: "other" }], providerLabels: labels, projects }).activity?.state, "waiting");
  assert.equal(toCard(dark, { key: "LW-2", agents: [{ ...running, id: "other" }, asking], providerLabels: labels, projects }).activity?.state, "waiting");
  // A status set by hand still wins.
  assert.equal(deriveStatus({ ...dark, metadata: { "multica.ticket": { status: "blocked" } } }, [asking]).key, "blocked");
});

test("agents page (issue #96): one row per provider and model, grouped by provider, waiting flagged", () => {
  const providers = [
    { provider: "claude", label: "Claude", available: false, models: [] },
    { provider: "fake-agent", label: "Fake agent", available: true, models: [{ id: "echo-mini", label: "Echo mini" }, { id: "echo-1", label: "Echo 1", isDefault: true }] },
  ];
  const permission = { id: "permission-1", name: "shell", title: "Run it" };
  const agents: LocalAgent[] = [
    { ...running, pendingPermissions: [permission] },
    { ...finished, provider: "claude", model: "opus", id: "c-1" },
  ];
  const rows = model.agentSummaries(providers, agents, () => []);
  assert.deepEqual(
    rows.map((row) => [row.id, row.group, row.name, row.runtimeOnline, row.waiting]),
    [
      ["fake-agent/echo-1", "Fake agent", "Echo 1", true, true],
      ["fake-agent/echo-mini", "Fake agent", "Echo mini", true, false],
      // Used but no longer available: still listed, offline.
      ["claude/opus", "Claude", "opus", false, false],
    ],
  );
});
