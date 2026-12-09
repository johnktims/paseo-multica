import assert from "node:assert/strict";
import { test } from "node:test";
import type { IssueCard } from "../shared/contracts.ts";
import { LEGACY_SOURCE, migrateViewSettings, viewSettings } from "../shared/contracts.ts";
import { assigneeOptions, DEFAULT_ASSIGNEE_FILTER, matchesAssignees, selectedKeys } from "./assignee-filter.ts";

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

test("defaults to everyone", () => {
  assert.equal(DEFAULT_ASSIGNEE_FILTER, null);
  assert.equal(issues.filter((issue) => matchesAssignees(issue, DEFAULT_ASSIGNEE_FILTER, me)).length, issues.length);
});

test("everyone reads as every chip selected; a list reads as itself", () => {
  const options = assigneeOptions(issues, me);
  assert.deepEqual(selectedKeys(null, options), options.map((option) => option.key));
  assert.deepEqual(selectedKeys(["me"], options), ["me"]);
});

test("a filter that picks me, my agents and unassigned tickets I created hides the rest", () => {
  const shown = issues.filter((issue) => matchesAssignees(issue, ["me", "my-agents", "unassigned-mine"], me)).map((issue) => issue.id);
  assert.deepEqual(shown, ["mine", "free", "free-from-my-agent", "my-agent"]);
});

test("the saved filter migrates: the old default becomes everyone, a chosen list stays", () => {
  // Since version 3 the filter is saved per host; older values wait under the legacy source.
  const saved = (values: unknown, version: number) => viewSettings.schema.parse(migrateViewSettings(values, version)).sources[LEGACY_SOURCE]?.assignees;
  assert.equal(saved({ selection: "all", assignees: ["my-agents", "me", "unassigned-mine"] }, 1), null);
  assert.deepEqual(saved({ assignees: ["me"] }, 1), ["me"]);
  assert.deepEqual(saved({ assignees: ["me", "my-agents", "unassigned-mine"] }, 2), ["me", "my-agents", "unassigned-mine"]);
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

test("local connection (issue #96): one chip per agent and model, and Unassigned; no Me, no mine/others", () => {
  const local = { userId: "local", agentIds: ["fake-agent", "fake-agent/echo-1"], local: true };
  const cards = [
    card("echo", "agent", "fake-agent/echo-1", "Fake agent", ""),
    card("mini", "agent", "fake-agent/echo-mini", "Fake agent", ""),
    card("draft", null, null, null, ""),
  ];
  cards.forEach((item) => (item.creatorId = null));
  assert.deepEqual(assigneeOptions(cards, local), [
    { key: "id:fake-agent/echo-1", label: "Fake agent · echo-1" },
    { key: "id:fake-agent/echo-mini", label: "Fake agent · echo-mini" },
    { key: "unassigned", label: "Unassigned" },
  ]);
  const shown = (selected: string[] | null) => cards.filter((item) => matchesAssignees(item, selected, local)).map((item) => item.id);
  assert.deepEqual(shown(null), ["echo", "mini", "draft"]);
  assert.deepEqual(shown(["id:fake-agent/echo-mini"]), ["mini"]);
  assert.deepEqual(shown(["unassigned"]), ["draft"]);
  // A filter saved before: the Multica unassigned keys still mean Unassigned; My work is every agent's.
  assert.deepEqual(shown(["unassigned-others"]), ["draft"]);
  assert.deepEqual(shown(["me", "my-agents"]), ["echo", "mini"]);
});
