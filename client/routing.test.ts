import assert from "node:assert/strict";
import { test } from "node:test";
import { boardSourceHost, movedByPicker, movedSection, planOpen, sectionHost } from "./routing.ts";

const ticket = { screenId: "issue", params: { issueId: "i1", scope: "all", host: "b" } };

test("a screen of this host opens here and says so", () => {
  assert.deepEqual(planOpen("a", "a", false, ticket), { via: "here", input: { screenId: "issue", params: { issueId: "i1", scope: "all", host: "b", onHost: "a" } } });
});

test("another host's screen is opened by that host's copy, so Paseo's picker names it", () => {
  const plan = planOpen("b", "a", true, ticket);
  assert.equal(plan.via, "there");
  assert.equal(plan.input.params?.onHost, "b");
});

test("an older copy on the other host can't open it: here, with the host in the params and no onHost", () => {
  const plan = planOpen("b", "a", false, { screenId: "issue", params: { ...ticket.params, onHost: "x" } });
  assert.equal(plan.via, "fallback");
  assert.deepEqual(plan.input.params, ticket.params);
});

test("only a screen opened on another host than its own was moved by the picker", () => {
  assert.equal(movedByPicker({ onHost: "b" }, "a"), true);
  assert.equal(movedByPicker({ onHost: "a" }, "a"), false);
  // Opened by an older copy (or a push, or an older link): never treated as moved.
  assert.equal(movedByPicker({ host: "b" }, "a"), false);
  // The screen's own host isn't known yet.
  assert.equal(movedByPicker({ onHost: "b" }, null), false);
});

test("moving the picker back to the host a screen was opened on shows it again", () => {
  const opened = planOpen("b", "a", true, ticket).input.params ?? {};
  assert.equal(movedByPicker(opened, "a"), true);
  assert.equal(movedByPicker(opened, "b"), false);
});

test("an Issues board follows the route host in both directions, including older links", () => {
  const opened = planOpen("a", "a", false, { screenId: "board", params: { section: "board" } }).input.params!;
  assert.equal(boardSourceHost(opened, "a"), "a");
  assert.equal(boardSourceHost(opened, "b"), "b");
  assert.equal(boardSourceHost(opened, "a"), "a");
  assert.equal(boardSourceHost({ section: "board" }, "b"), "b");
});

test("an older host's board uses the requested source until the header moves the screen", () => {
  const plan = planOpen("b", "a", false, { screenId: "board", params: { section: "board" } });
  assert.equal(plan.via, "fallback");
  assert.equal(boardSourceHost(plan.input.params!, "a"), "b");
  assert.equal(boardSourceHost(plan.input.params!, "c"), "c");
});

test("the board belongs on its host; a merged list stays where it is; a single-host list on that host", () => {
  const hosts = { here: "a", board: "b", shown: ["a", "b"] };
  assert.equal(sectionHost("board", hosts), "b");
  assert.equal(sectionHost("inbox", hosts), "a");
  assert.equal(sectionHost("inbox", { ...hosts, shown: ["b"] }), "b");
  assert.equal(sectionHost("agents", { ...hosts, shown: ["b"] }), "b");
});

test("a moved screen shows the picked host's equivalent list", () => {
  assert.equal(movedSection("issue", { scope: "inbox-ticket" }), "inbox");
  assert.equal(movedSection("issue", { scope: "inbox-list" }), "inbox");
  assert.equal(movedSection("issue", { scope: "all" }), "board");
  assert.equal(movedSection("pr", {}), "prs");
  assert.equal(movedSection("board", { section: "working" }), "working");
  assert.equal(movedSection("board", {}), "board");
});
