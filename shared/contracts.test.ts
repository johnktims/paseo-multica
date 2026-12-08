import assert from "node:assert/strict";
import { test } from "node:test";
import { addCommentRpc, cancelRunRpc, connection, inboxActionRpc, issueRpc, jobStepsRpc, prPageRpc, setStatusRpc, stepLogRpc, workspacesRpc } from "./contracts.ts";
import { configPath } from "../server/api.ts";

test("ids that could be read as CLI flags are refused at the boundary", () => {
  assert.ok(issueRpc.input.safeParse({ id: "LUM-12" }).success);
  assert.ok(issueRpc.input.safeParse({ id: "6f1c2a3e-0000-4000-8000-000000000001" }).success);
  for (const id of ["--workspace-id=x", "-x", "", "a b", "../x"]) assert.equal(issueRpc.input.safeParse({ id }).success, false, id);
  assert.equal(setStatusRpc.input.safeParse({ issueId: "LUM-1", status: "--all" }).success, false);
  assert.ok(setStatusRpc.input.safeParse({ issueId: "LUM-1", status: "in_progress" }).success);
  assert.equal(addCommentRpc.input.safeParse({ issueId: "LUM-1", content: "x", parentId: "--parent" }).success, false);
  assert.equal(inboxActionRpc.input.safeParse({ issueId: "LUM-1", notificationId: "-n", action: "read", until: null }).success, false);
  assert.equal(cancelRunRpc.input.safeParse({ issueId: "-i", runId: "r1" }).success, false);
  assert.equal(issueRpc.input.safeParse({ id: "LUM-1", connection: "../ops" }).success, false);
});

test("profile names can't leave the profiles directory", () => {
  for (const profile of ["ops", "dev.local", "team_2"]) assert.ok(workspacesRpc.input.safeParse({ profile }).success, profile);
  for (const profile of ["..", ".", "../../x", "a/b", "-p", ""]) {
    assert.equal(workspacesRpc.input.safeParse({ profile }).success, false, profile);
    assert.equal(connection.safeParse({ id: "x", label: "X", profile, workspaceId: null }).success, false, profile);
  }
  assert.throws(() => configPath({ PASEO_MULTICA_CONFIG: "/tmp/c/config.json" }, "../../x"), /isn't a profile name/);
  assert.equal(configPath({ PASEO_MULTICA_CONFIG: "/tmp/c/config.json" }, "ops"), "/tmp/c/profiles/ops/config.json");
});

test("repo names can't walk up a REST path, and job ids are whole numbers", () => {
  assert.ok(prPageRpc.input.safeParse({ repo: "lumen-demo/checkout-web", number: 1 }).success);
  assert.ok(prPageRpc.input.safeParse({ repo: "o/.github", number: 1 }).success);
  for (const repo of ["x/..", "../x", "x/.", "./x"]) assert.equal(prPageRpc.input.safeParse({ repo, number: 1 }).success, false, repo);
  assert.equal(jobStepsRpc.input.safeParse({ repo: "x/..", jobId: 1 }).success, false);
  assert.equal(jobStepsRpc.input.safeParse({ repo: "o/r", jobId: 1.5 }).success, false);
  assert.equal(stepLogRpc.input.safeParse({ repo: "o/r", jobId: 7, step: 1, before: -1 }).success, false);
  assert.ok(stepLogRpc.input.safeParse({ repo: "o/r", jobId: 7, step: 1, before: null }).success);
});
