import assert from "node:assert/strict";
import { test } from "node:test";
import { eventText, latestStep, toActivityEvents, toRunEntries, toTranscript, triggerLabel, type RawRunDetail } from "./runs.ts";
import { toRun } from "./agents.ts";

const people = new Map([
  ["u1", "Ada"],
  ["a1", "Builder"],
]);
const statuses = new Map([
  ["todo", "Todo"],
  ["in_progress", "In Progress"],
]);

function run(overrides: Partial<RawRunDetail>): RawRunDetail {
  return { id: "r", status: "completed", created_at: "2026-01-01T00:00:00Z", agent_id: "a1", ...overrides };
}

test("trigger labels: the first run is the initial run, comments name their author", () => {
  assert.equal(triggerLabel(run({ attribution: { evidence: { kind: "issue_assignment" }, initiator: { name: "Ada" } } }), true), "Initial run");
  assert.equal(triggerLabel(run({ attribution: { evidence: { kind: "comment" }, initiator: { name: "Ada" } } }), false), "Comment by Ada");
  assert.equal(triggerLabel(run({ attribution: { evidence: { kind: "comment_mention" }, initiator: { name: "Ada" } } }), false), "Mention by Ada");
  assert.equal(triggerLabel(run({ attribution: { evidence: { kind: "issue_assignment" }, initiator: { name: "Ada" } } }), false), "Assigned by Ada");
  assert.equal(triggerLabel(run({}), false), "Run");
});

test("latest step is the newest tool call's subject, else the newest text", () => {
  assert.equal(
    latestStep([
      { seq: 1, type: "text", content: "Looking around" },
      { seq: 3, type: "tool_use", tool: "Bash", input: { command: "npm test\n  --watch=false" } },
      { seq: 2, type: "tool_result", tool: "Bash", output: "ok" },
    ]),
    "npm test --watch=false",
  );
  assert.equal(latestStep([{ seq: 1, type: "text", content: "Thinking about it" }, { seq: 2, type: "tool_result", output: "x" }]), "Thinking about it");
  assert.equal(latestStep([{ seq: 1, type: "tool_use", tool: "TodoWrite", input: {} }]), "TodoWrite");
  assert.equal(latestStep([]), null);
});

test("transcript keeps order, trims long output and drops empty text", () => {
  const entries = toTranscript([
    { seq: 2, type: "tool_result", tool: "Bash", output: "x".repeat(3000) },
    { seq: 1, type: "tool_use", tool: "Bash", input: { command: "ls" } },
    { seq: 3, type: "text", content: "  " },
  ]);
  assert.deepEqual(entries.map((entry) => entry.kind), ["tool", "result"]);
  assert.equal(entries[0]!.text, "ls");
  assert.ok(entries[1]!.text.length < 2100);
});

test("run entries: oldest first, tokens summed, steps only for active runs", () => {
  const entries = toRunEntries(
    [
      run({ id: "new", status: "running", created_at: "2026-01-02T00:00:00Z" }),
      run({ id: "old", created_at: "2026-01-01T00:00:00Z", usage: [{ input_tokens: 100, output_tokens: 20 }, { input_tokens: 5 }] }),
    ],
    people,
    new Map([
      ["new", "npm test"],
      ["old", "stale"],
    ]),
  );
  assert.deepEqual(entries.map((entry) => entry.id), ["old", "new"]);
  assert.equal(entries[0]!.tokens, 125);
  assert.equal(entries[0]!.latestStep, null);
  assert.equal(entries[0]!.trigger, "Initial run");
  assert.equal(entries[1]!.latestStep, "npm test");
  assert.equal(entries[1]!.agentName, "Builder");
});

test("events: readable text, task records dropped, actors resolved", () => {
  const events = toActivityEvents(
    [
      { id: "1", type: "activity", action: "status_changed", actor_id: "a1", actor_type: "agent", created_at: "t1", details: { from: "todo", to: "in_progress" } },
      { id: "2", type: "activity", action: "task_completed", actor_id: "a1", actor_type: "agent", created_at: "t2" },
      { id: "3", type: "comment", created_at: "t3" },
      { id: "4", type: "activity", action: "assignee_changed", actor_id: "u1", actor_name: "Ada L", actor_type: "member", created_at: "t4", details: { to: "a1" } },
    ],
    people,
    statuses,
  );
  assert.deepEqual(
    events.map((event) => `${event.actorName} ${event.text}`),
    ["Builder changed status from Todo to In Progress", "Ada L assigned to Builder"],
  );
  assert.equal(events[0]!.actorIsAgent, true);
  assert.equal(eventText({ id: "x", action: "priority_changed", created_at: "t", details: { to: "high" } }, people, statuses), "set priority to High");
  assert.equal(eventText({ id: "x", action: "squad_leader_evaluated", created_at: "t" }, people, statuses), "squad leader evaluated");
});

test("what the real server sends (issue #153): no trigger_summary, {to_id, to_type} for an assignment, output_truncated", () => {
  const people = new Map([["agent-1", "Builder"]]);
  // A run's summary comes from its attribution.
  const run = { id: "r1", status: "completed", created_at: "2026-01-01T00:00:00Z", attribution: { evidence: { kind: "issue_assignment" }, originator: { name: "Alex" } } };
  assert.equal(toRun(run, "Builder", new Map()).summary, "Assigned by Alex");
  assert.equal(toRun({ id: "r2", status: "queued", created_at: "2026-01-01T00:00:00Z" }, "Builder", new Map()).summary, null);
  assert.equal(eventText({ action: "assignee_changed", details: { to_id: "agent-1", to_type: "agent" } } as never, people, new Map()), "assigned to Builder");
  assert.deepEqual(
    toTranscript([{ id: "m1", type: "tool_result", tool: "exec_command", output: "line 1", output_truncated: true, created_at: "2026-01-01T00:00:00Z" } as never]).map((entry) => entry.text),
    ["line 1\n…"],
  );
});
