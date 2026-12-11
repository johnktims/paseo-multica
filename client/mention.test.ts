import assert from "node:assert/strict";
import { test } from "node:test";
import { applyMention, mentionDisplay, mentionEdit, mentionQuery, mentionSuggestions } from "./mention.ts";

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

const REVIEWER = "[@Reviewer](mention://agent/b1)";

test("the box shows a mention as @Name; the stored text keeps Multica's link (issue #153)", () => {
  assert.deepEqual(mentionDisplay(`${REVIEWER} can you check?`).text, "@Reviewer can you check?");
  assert.deepEqual(mentionDisplay(`hi ${REVIEWER} and [@Sam's SWE](mention://agent/a3) `).text, "hi @Reviewer and @Sam's SWE ");
  assert.deepEqual(mentionDisplay("no mentions [a](https://example.com)").text, "no mentions [a](https://example.com)");
  // Picking from the suggestions, then typing: the stored text is what is sent.
  const picked = applyMention("@rev", { id: "b1", name: "Reviewer" });
  assert.equal(mentionDisplay(picked).text, "@Reviewer ");
  assert.equal(mentionEdit(picked, "@Reviewer can you check?").text, `${REVIEWER} can you check?`);
});

test("typing and deleting around a mention keeps it; touching it removes it whole", () => {
  const stored = `${REVIEWER} ok`;
  // Typing before and after.
  assert.deepEqual(mentionEdit(stored, "hey @Reviewer ok"), { text: `hey ${REVIEWER} ok`, caret: null });
  assert.deepEqual(mentionEdit(stored, "@Reviewer ok!"), { text: `${REVIEWER} ok!`, caret: null });
  // Backspace on its last character, or Delete on its first: the whole mention goes, caret where it was.
  assert.deepEqual(mentionEdit(stored, "@Reviewe ok"), { text: " ok", caret: 0 });
  assert.deepEqual(mentionEdit(`a ${REVIEWER}`, "a @Reviewe"), { text: "a ", caret: 2 });
  assert.deepEqual(mentionEdit(stored, "Reviewer ok"), { text: " ok", caret: 0 });
  // A selection across part of it and the text after.
  assert.deepEqual(mentionEdit(stored, "@Revi"), { text: "", caret: 0 });
  // Replacing a selection that covers part of it with new text.
  assert.deepEqual(mentionEdit(`x ${REVIEWER} y`, "x @Revz y"), { text: "x z y", caret: 3 });
  // Typing inside it makes it plain text.
  assert.deepEqual(mentionEdit(stored, "@Revxiewer ok"), { text: "@Revxiewer ok", caret: null });
  // Clearing the box.
  assert.deepEqual(mentionEdit(stored, ""), { text: "", caret: null });
  // Pasting a link turns it into a mention.
  assert.equal(mentionDisplay(mentionEdit("", `${REVIEWER} hi`).text).text, "@Reviewer hi");
});

test("a mention at the end isn't an @ query, and the suggestions don't replace it", () => {
  assert.equal(mentionQuery(REVIEWER), null);
  assert.equal(mentionQuery(`${REVIEWER} @do`), "do");
  assert.equal(applyMention(`${REVIEWER} @do`, { id: "d1", name: "Docs Bot" }), `${REVIEWER} [@Docs Bot](mention://agent/d1) `);
});

test("a name with brackets is one mention", () => {
  const picked = applyMention("@bet", { id: "c1", name: "[beta] Helper" });
  assert.equal(picked, "[@[beta] Helper](mention://agent/c1) ");
  assert.equal(mentionDisplay(`${picked}hi ${REVIEWER}`).text, "@[beta] Helper hi @Reviewer");
  assert.deepEqual(mentionEdit(picked, "@[beta] Helpe"), { text: "", caret: 0 });
  // Text that only looks like the start of one stays as it is.
  assert.equal(mentionDisplay(`see [@note ${REVIEWER}`).text, "see [@note @Reviewer");
});
