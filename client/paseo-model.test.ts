import assert from "node:assert/strict";
import { test } from "node:test";
import { agentState, capped, compareAgents, compareWorkspaces, isWithin, NO_PROJECT_KEY, stateTone, workspaceGroup, ticketsInWorkspace, workspaceForDir, workspacesOnBranches, type AgentLike, type WorkspaceLike } from "./paseo-model.ts";

const agent = (over: Partial<AgentLike>): AgentLike => ({ status: "idle", requiresAttention: false, attentionReason: null, lastActivityAt: "2026-01-01T10:00:00Z", ...over });

test("agent states follow Paseo's attention fields", () => {
  assert.equal(agentState(agent({ requiresAttention: true, attentionReason: "permission", status: "running" })), "needs_input");
  assert.equal(agentState(agent({ status: "error" })), "error");
  assert.equal(agentState(agent({ requiresAttention: true, attentionReason: "error" })), "error");
  assert.equal(agentState(agent({ status: "running" })), "running");
  assert.equal(agentState(agent({ status: "initializing" })), "running");
  assert.equal(agentState(agent({ requiresAttention: true, attentionReason: "finished" })), "unread");
  assert.equal(agentState(agent({})), "idle");
  assert.equal(agentState(agent({ status: "closed" })), "idle");
});

test("agents that need you come first, then the most recently active", () => {
  const list = [
    agent({ lastActivityAt: "2026-01-01T09:00:00Z" }),
    agent({ status: "running", lastActivityAt: "2026-01-01T08:00:00Z" }),
    agent({ requiresAttention: true, attentionReason: "finished", lastActivityAt: "2026-01-01T07:00:00Z" }),
    agent({ requiresAttention: true, attentionReason: "permission", lastActivityAt: "2026-01-01T06:00:00Z" }),
    agent({ lastActivityAt: "2026-01-01T11:00:00Z" }),
  ];
  const sorted = [...list].sort(compareAgents).map((item) => `${agentState(item)}@${item.lastActivityAt.slice(11, 13)}`);
  assert.deepEqual(sorted, ["needs_input@06", "unread@07", "running@08", "idle@11", "idle@09"]);
});

const ws = (name: string, over: Partial<WorkspaceLike> = {}): WorkspaceLike => {
  const projectDisplayName = over.projectDisplayName === undefined ? "app" : over.projectDisplayName;
  return { project: { key: `project:${projectDisplayName}` }, projectDisplayName, indicator: "done", pinnedAt: null, lastPromptAt: null, createdAt: "2026-01-01T00:00:00Z", name, title: null, ...over };
};
// A workspace in no project, as Paseo 0.22 reports it.
const loose = (name: string, over: Partial<WorkspaceLike> = {}): WorkspaceLike => ws(name, { project: null, projectDisplayName: null, ...over });

test("workspaces group by project name, pinned and attention first, then the latest prompt", () => {
  const list = [
    ws("zeta", { projectDisplayName: "Zoo", project: { key: "project:Zoo" } }),
    ws("old", { lastPromptAt: "2026-01-01T01:00:00Z" }),
    ws("new", { lastPromptAt: "2026-01-02T01:00:00Z" }),
    ws("asks", { indicator: "needs_input" }),
    ws("pinned", { pinnedAt: "2026-01-01T00:00:00Z" }),
    ws("alpha", { projectDisplayName: "billing", project: { key: "project:billing" } }),
  ];
  assert.deepEqual([...list].sort(compareWorkspaces).map((item) => item.name), ["pinned", "asks", "new", "old", "alpha", "zeta"]);
});

test("a workspace in no project joins one No project group after every project", () => {
  assert.deepEqual(workspaceGroup(loose("scratch")), { key: NO_PROJECT_KEY, title: "No project" });
  assert.deepEqual(workspaceGroup(ws("app")), { key: "project:app", title: "app" });
  const list = [loose("scratch", { indicator: "needs_input" }), ws("zeta", { projectDisplayName: "Zoo", project: { key: "project:Zoo" } }), loose("notes", { pinnedAt: "2026-01-01T00:00:00Z" }), ws("alpha")];
  assert.deepEqual([...list].sort(compareWorkspaces).map((item) => item.name), ["alpha", "zeta", "notes", "scratch"]);
});

test("a project without a display name still gets a group title", () => {
  const nameless = ws("app", { project: { key: "project:x" }, projectDisplayName: null });
  assert.deepEqual(workspaceGroup(nameless), { key: "project:x", title: "Unnamed project" });
  assert.deepEqual(workspaceGroup(ws("app", { project: { key: "project:y" }, projectDisplayName: "  " })), { key: "project:y", title: "Unnamed project" });
  assert.doesNotThrow(() => [nameless, ws("other"), loose("scratch")].sort(compareWorkspaces));
});

test("waiting ranks with running and has its own tone", () => {
  const list = [ws("done"), ws("waits", { indicator: "waiting", lastPromptAt: "2026-01-02T00:00:00Z" }), ws("runs", { indicator: "running", lastPromptAt: "2026-01-01T12:00:00Z" }), ws("failed", { indicator: "failed" })];
  assert.deepEqual([...list].sort(compareWorkspaces).map((item) => item.name), ["failed", "waits", "runs", "done"]);
  assert.equal(stateTone("waiting"), "queued");
  assert.equal(stateTone("running"), "success");
  assert.equal(stateTone("needs_input"), "warning");
  assert.equal(stateTone("failed"), "danger");
  assert.equal(stateTone("error"), "danger");
  assert.equal(stateTone("attention"), "unread");
  assert.equal(stateTone("unread"), "unread");
  assert.equal(stateTone("done"), "textMuted");
  assert.equal(stateTone("idle"), "textMuted");
});

test("capped lists show the first few until expanded", () => {
  assert.deepEqual(capped([1, 2, 3, 4], 3, false), { shown: [1, 2, 3], hidden: 1 });
  assert.deepEqual(capped([1, 2, 3, 4], 3, true), { shown: [1, 2, 3, 4], hidden: 0 });
  assert.deepEqual(capped([1, 2], 3, false), { shown: [1, 2], hidden: 0 });
});

test("isWithin compares whole path segments", () => {
  assert.equal(isWithin("/code/app", "/code/app"), true);
  assert.equal(isWithin("/code/app/", "/code/app"), true);
  assert.equal(isWithin("/code/app", "/code/app/src/x"), true);
  assert.equal(isWithin("/code/app", "/code/apple"), false);
  assert.equal(isWithin("/code/app", "/code"), false);
  assert.equal(isWithin("/", "/anything"), true);
  assert.equal(isWithin("", "/x"), false);
});

const dirWs = (key: string, directory: string, branch: string | null = null) => ({ key, directory, branch });

test("a run directory belongs to the deepest workspace containing it, under either spelling", () => {
  const all = [dirWs("runs", "/data/runs"), dirWs("one", "/data/runs/abc/workdir"), dirWs("other", "/code/web")];
  assert.equal(workspaceForDir(all, ["/data/runs/abc/workdir/pkg"])?.key, "one");
  assert.equal(workspaceForDir(all, ["/data/runs/def/workdir"])?.key, "runs");
  assert.equal(workspaceForDir(all, ["/private/data/x", "/code/web/x"])?.key, "other");
  assert.equal(workspaceForDir(all, ["/elsewhere"]), null);
  assert.equal(workspaceForDir(all, [null, undefined]), null);
});

test("a PR's head branch finds the workspaces on it", () => {
  const all = [dirWs("a", "/a", "lum-1-fix"), dirWs("b", "/b", "main"), dirWs("c", "/c", null)];
  assert.deepEqual(workspacesOnBranches(all, ["lum-1-fix", null]).map((item) => item.key), ["a"]);
  assert.deepEqual(workspacesOnBranches(all, []), []);
});

test("a workspace row lists the tickets whose run directory is in it, not in a deeper workspace", () => {
  const all = [dirWs("runs", "/data/runs"), dirWs("one", "/data/runs/abc")];
  const dirs = [
    { issueId: "i1", path: "/data/runs/abc/workdir", rawPath: "/data/runs/abc/workdir", active: false },
    { issueId: "i2", path: "/data/runs/def/workdir", rawPath: "/data/runs/def/workdir", active: false },
    { issueId: "i3", path: "/data/runs/ghi/workdir", rawPath: "/data/runs/ghi/workdir", active: true },
  ];
  assert.deepEqual(ticketsInWorkspace(all[0]!, all, dirs).map((dir) => dir.issueId), ["i3", "i2"]);
  assert.deepEqual(ticketsInWorkspace(all[1]!, all, dirs).map((dir) => dir.issueId), ["i1"]);
});
