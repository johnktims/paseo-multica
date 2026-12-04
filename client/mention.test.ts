import assert from "node:assert/strict";
import { test } from "node:test";
import { applyMention, mentionQuery, mentionSuggestions } from "./mention.ts";

const agents = [
  { id: "a1", name: "Helper Bot" },
  { id: "a2", name: "Sam's CI Bot" },
  { id: "a3", name: "Sam's SWE" },
];

test("finds the @ query being typed at the end of the draft", () => {
  assert.equal(mentionQuery("hey @sa"), "sa");
  assert.equal(mentionQuery("@"), "");
  assert.equal(mentionQuery("email me@example.com"), null);
  assert.equal(mentionQuery("done @sam "), null);
});

test("suggests usable agents matching the query, best match first", () => {
  assert.deepEqual(mentionSuggestions(agents, "samsw").map((a) => a.id), ["a3"]);
  assert.deepEqual(mentionSuggestions(agents, "sa").map((a) => a.id), ["a2", "a3"]);
  assert.deepEqual(mentionSuggestions(agents, "").map((a) => a.id), ["a1", "a2", "a3"]);
});

test("replaces the typed @ query with a mention link", () => {
  assert.equal(applyMention("please @sa", agents[2]), "please [@Sam's SWE](mention://agent/a3) ");
});
