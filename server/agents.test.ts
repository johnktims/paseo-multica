import assert from "node:assert/strict";
import { test } from "node:test";
import { issueActivity, summarizeRuns, toRun, usableAgents } from "./agents.ts";
import { runLabel } from "../client/run-label.ts";

const run = (id: string, status: string, createdAt: string) => ({ id, status, created_at: createdAt });

test("lists every active run and marks the agent working", () => {
  const summary = summarizeRuns([
    run("a", "running", "2026-12-03T03:00:00Z"),
    run("b", "queued", "2026-12-03T02:00:00Z"),
    run("c", "completed", "2026-12-03T01:00:00Z"),
  ]);
  assert.equal(summary.working, true);
  assert.deepEqual(summary.activeRuns.map((r) => r.id), ["a", "b"]);
  assert.equal(summary.lastRun?.id, "c");
});

test("idle agent shows its latest finished run", () => {
  const summary = summarizeRuns([
    run("old", "completed", "2026-12-01T00:00:00Z"),
    run("new", "failed", "2026-12-02T00:00:00Z"),
  ]);
  assert.equal(summary.working, false);
  assert.deepEqual(summary.activeRuns, []);
  assert.equal(summary.lastRun?.id, "new");
});

test("usable agents are your own plus shared agents that target you or the whole workspace", () => {
  const me = "me";
  const agent = (id: string, owner: string, mode: string, targets: { target_type: string; target_id: string }[] = []) => ({
    id,
    name: id,
    owner_id: owner,
    permission_mode: mode,
    invocation_targets: targets,
  });
  const usable = usableAgents(
    [
      agent("mine", me, "private"),
      agent("someone-private", "other", "private"),
      agent("shared-with-me", "other", "public_to", [{ target_type: "member", target_id: me }]),
      agent("shared-with-workspace", "other", "public_to", [{ target_type: "workspace", target_id: "ws" }]),
      agent("shared-with-someone-else", "other", "public_to", [{ target_type: "member", target_id: "third" }]),
    ],
    me,
  );
  assert.deepEqual(usable.map((a) => a.id), ["mine", "shared-with-me", "shared-with-workspace"]);
});

test("active issue ids come from queued, dispatched and running runs only", () => {
  const withIssue = (id: string, status: string, issue: string | null) => ({ ...run(id, status, "2026-12-03T00:00:00Z"), issue_id: issue });
  const ids = issueActivity([
    withIssue("a", "running", "i1"),
    withIssue("b", "queued", "i2"),
    withIssue("c", "dispatched", "i3"),
    withIssue("d", "completed", "i4"),
    withIssue("e", "failed", "i1"),
    withIssue("f", "running", null),
  ]);
  assert.deepEqual([...ids.keys()].sort(), ["i1", "i2", "i3"]);
});

test("activity per ticket: running wins over queued, and names the agent", () => {
  const task = (id: string, issue: string | null, status: string, agent: string, startedAt: string | null) => ({
    id,
    issue_id: issue,
    status,
    agent_id: agent,
    created_at: "2026-12-03T00:00:00Z",
    started_at: startedAt,
  });
  const activity = issueActivity(
    [
      task("a", "i1", "queued", "ag2", null),
      task("b", "i1", "running", "ag1", "2026-12-03T01:00:00Z"),
      task("c", "i2", "dispatched", "ag2", null),
      task("d", "i3", "waiting_local_directory", "ag3", null),
      task("e", "i4", "completed", "ag1", "2026-12-03T00:30:00Z"),
      task("f", null, "running", "ag1", "2026-12-03T02:00:00Z"),
    ],
    new Map([["ag1", "Builder"], ["ag2", "Reviewer"]]),
  );
  assert.deepEqual(Object.fromEntries(activity), {
    i1: { state: "running", agentId: "ag1", agentName: "Builder" },
    i2: { state: "queued", agentId: "ag2", agentName: "Reviewer" },
    i3: { state: "queued", agentId: "ag3" },
  });
});

test("activity carries the agent's emoji when it has one", () => {
  const activity = issueActivity([{ id: "a", issue_id: "i1", status: "running", agent_id: "ag1", created_at: "2026-12-03T01:00:00Z", started_at: "2026-12-03T01:00:00Z" }], new Map([["ag1", "Builder"]]), new Map([["ag1", "🛠️"]]));
  assert.deepEqual(activity.get("i1"), { state: "running", agentId: "ag1", agentName: "Builder", agentEmoji: "🛠️" });
});

// Issue #157: Multica's chat turns and Quick Creates carry `issue_id: ""`; they once read "No issue".
test("a chat turn names its chat and a Quick Create says so", () => {
  const issues = new Map([["i1", { identifier: "LUM-1", title: "Retry timeouts" }]]);
  const chats = new Map([["c1", "Release wording"]]);
  const chat = toRun({ ...run("r1", "running", "2026-12-03T03:00:00Z"), issue_id: "", kind: "chat", chat_session_id: "c1" }, "Docs Bot", issues, chats);
  assert.equal(chat.issueId, null);
  assert.deepEqual(chat.chat, { id: "c1", title: "Release wording" });
  assert.equal(runLabel(chat), "Chat: Release wording");
  const untitled = toRun({ ...run("r2", "running", "2026-12-03T03:00:00Z"), issue_id: "", kind: "chat", chat_session_id: "c2" }, "Docs Bot", issues, chats);
  assert.equal(runLabel(untitled), "Chat: with Docs Bot");
  const quick = toRun({ ...run("r3", "failed", "2026-12-03T03:00:00Z"), issue_id: "", kind: "quick_create" }, "Helper", issues);
  assert.equal(quick.quickCreate, true);
  assert.equal(runLabel(quick), "Quick create");
  const ticket = toRun({ ...run("r4", "running", "2026-12-03T03:00:00Z"), issue_id: "i1", kind: "direct" }, "Builder", issues);
  assert.equal(runLabel(ticket), "LUM-1 Retry timeouts");
  assert.equal(ticket.chat, undefined);
  assert.equal(ticket.quickCreate, undefined);
});
