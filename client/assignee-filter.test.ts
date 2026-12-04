import assert from "node:assert/strict";
import { test } from "node:test";
import type { IssueCard } from "../shared/contracts.ts";
import { assigneeOptions, DEFAULT_ASSIGNEE_FILTER, matchesAssignees } from "./assignee-filter.ts";

const card = (id: string, assigneeType: string | null, assigneeId: string | null, assigneeName: string | null, creatorId = "u-me"): IssueCard => ({
  id,
  identifier: id,
  title: id,
  statusCategory: "todo",
  statusName: "todo",
  statusKey: "todo",
  priority: "none",
  assigneeName,
  assigneeId,
  assigneeType,
  creatorId,
  blockedCount: 0,
  projectId: null,
  lastActivityAt: null,
});

const me = { userId: "u-me", agentIds: ["a-mine"] };
const issues = [
  card("mine", "member", "u-me", "Me"),
  card("free", null, null, null),
  card("free-from-my-agent", null, null, null, "a-mine"),
  card("free-from-others", null, null, null, "u-other"),
  card("my-agent", "agent", "a-mine", "My SWE"),
  card("teammate", "member", "u-other", "Teammate"),
  card("their-agent", "agent", "a-other", "TeammateBot"),
];

test("defaults to me, my agents, and unassigned tickets I or my agents created", () => {
  const shown = issues.filter((issue) => matchesAssignees(issue, DEFAULT_ASSIGNEE_FILTER, me)).map((issue) => issue.id);
  assert.deepEqual(shown, ["mine", "free", "free-from-my-agent", "my-agent"]);
});

test("unassigned tickets created by anyone else sit behind their own chip", () => {
  const shown = issues.filter((issue) => matchesAssignees(issue, ["unassigned-others"], me)).map((issue) => issue.id);
  assert.deepEqual(shown, ["free-from-others"]);
});

test("my agents covers only agents I own, and a named assignee matches by id", () => {
  assert.deepEqual(issues.filter((i) => matchesAssignees(i, ["my-agents"], me)).map((i) => i.id), ["my-agent"]);
  assert.deepEqual(issues.filter((i) => matchesAssignees(i, ["id:a-other"], me)).map((i) => i.id), ["their-agent"]);
  assert.deepEqual(issues.filter((i) => matchesAssignees(i, [], me)), []);
});

test("options list the fixed choices, then other assignees present, without repeating me or my agents", () => {
  assert.deepEqual(
    assigneeOptions(issues, me).map((option) => option.key),
    ["me", "my-agents", "unassigned-mine", "unassigned-others", "id:u-other", "id:a-other"],
  );
});
