import assert from "node:assert/strict";
import { test } from "node:test";
import { planFrame, SeenKeys, streamUrl } from "./stream-events.ts";

// Frames in the shapes observed on a running Multica (issue #134), with invented ids.
const issue = { id: "i1", identifier: "LUM-1", title: "Retry timeouts", status: "in_review", revision: 4, updated_at: "2026-12-01T10:00:00Z" };

test("ticket frames carry the row; the topics follow from it", () => {
  const created = planFrame({ type: "issue:created", actor_type: "member", actor_id: "m1", payload: { issue } });
  assert.equal(created?.issue?.id, "i1");
  assert.deepEqual(created?.topics, ["issues", "issue:i1"]);
  assert.equal(created?.key, "issue:i1:4");
  const updated = planFrame({ type: "issue:updated", payload: { issue: { ...issue, revision: 5 }, status_changed: true } });
  assert.equal(updated?.key, "issue:i1:5");
  assert.deepEqual(planFrame({ type: "issue:deleted", payload: { issue_id: "i1", project_id: null } })?.removed, "i1");
  const labels = planFrame({ type: "issue_labels:changed", payload: { issue_id: "i1", issue_revision: 6, labels: [{ id: "l1", name: "ui" }] } });
  assert.deepEqual(labels?.labels, { issueId: "i1", labels: [{ id: "l1", name: "ui" }], revision: 6 });
  assert.equal(planFrame({ type: "issue:updated", payload: {} }), null);
});

test("comments and the timeline announce the ticket; runs, inbox and chats ask for a refresh", () => {
  const comment = planFrame({ type: "comment:created", payload: { comment: { id: "c1", issue_id: "i1", revision: 1 } } });
  assert.deepEqual(comment?.topics, ["issue:i1"]);
  assert.equal(comment?.key, "comment:c1:1");
  assert.notEqual(planFrame({ type: "comment:updated", payload: { comment: { id: "c1", issue_id: "i1", revision: 2 } } })?.key, comment?.key);
  assert.deepEqual(planFrame({ type: "comment:deleted", payload: { comment_id: "c1", issue_id: "i1" } })?.topics, ["issue:i1"]);
  assert.deepEqual(planFrame({ type: "activity:created", payload: { issue_id: "i1", entry: { id: "a1", action: "status_changed" } } })?.topics, ["issue:i1"]);
  for (const type of ["task:queued", "task:dispatch", "task:running", "task:completed", "task:failed", "task:cancelled"]) {
    const plan = planFrame({ type, payload: { task_id: "t1", issue_id: "i1", agent_id: "a1", status: "x" } });
    assert.equal(plan?.runs, true, type);
    assert.equal(plan?.chats, undefined, type);
  }
  assert.equal(planFrame({ type: "task:completed", payload: { task_id: "t2", issue_id: "", chat_session_id: "s1" } })?.chats, true);
  for (const type of ["inbox:new", "inbox:read", "inbox:archived", "inbox:snoozed", "inbox:batch-read", "inbox:batch-archived"]) assert.equal(planFrame({ type, payload: {} })?.inbox, true, type);
  for (const type of ["chat:message", "chat:done", "chat:session_read", "chat:session_updated"]) assert.equal(planFrame({ type, payload: { chat_session_id: "s1" } })?.chats, true, type);
  assert.equal(planFrame({ type: "project:updated", payload: { project: { id: "p1" } } })?.names, true);
  // A run's transcript lines, usage, subscribers and the rest change nothing the plugin shows from the stream.
  for (const type of ["task:message", "task:progress", "task:usage", "agent:status", "subscriber:added", "issue_unread:changed", "environment:changed", "pong", "label:created"]) assert.equal(planFrame({ type, payload: {} }), null, type);
});

test("the stream's address comes from the server URL, with the workspace in the query", () => {
  assert.equal(streamUrl("http://localhost:8080", "w1"), "ws://localhost:8080/ws?workspace_id=w1");
  assert.equal(streamUrl("https://multica.example.test/", "w 2"), "wss://multica.example.test/ws?workspace_id=w%202");
  assert.equal(streamUrl("https://example.test/base", "w"), "wss://example.test/base/ws?workspace_id=w");
});

test("repeats are recognised, within the last N keys", () => {
  const seen = new SeenKeys(2);
  assert.equal(seen.add("a"), true);
  assert.equal(seen.add("a"), false);
  seen.add("b");
  seen.add("c");
  assert.equal(seen.add("a"), true, "forgotten after N newer keys");
});
