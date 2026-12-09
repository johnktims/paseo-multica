import assert from "node:assert/strict";
import { test } from "node:test";
import { AGENTS, PROJECTS, TIMELINES, WORKSPACES } from "./paseo-fixtures.ts";
import type { LocalAgent, LocalWorkspace, TimelineEntry } from "./paseo-api.ts";
import {
  assignKeys,
  deriveStatus,
  encodeId,
  labelOf,
  mainAgent,
  matchTicket,
  parseRunId,
  prefixCandidates,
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
  assert.deepEqual(parseRunId(runId(finished.id, 4)), { agent: finished.id, seq: 4 });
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
