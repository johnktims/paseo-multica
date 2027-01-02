import assert from "node:assert/strict";
import { test } from "node:test";
import { boardScreenTitle } from "./screen-title.ts";
import { noteWideSection, onWideSectionChange, wideSectionOf } from "./wide-sections.ts";

// SWE-3026: the title stayed on the section the wide screen was opened with.
test("a wide screen's title follows the section it shows, and asks again only on a change", () => {
  const params = { section: "inbox", at: "1" };
  const title = () => boardScreenTitle(params, { moved: false, shown: wideSectionOf(params) });
  let asked = 0;
  const stop = onWideSectionChange(() => asked++);
  noteWideSection(params, "inbox");
  assert.deepEqual([title(), asked], ["Inbox", 0]);
  noteWideSection(params, "agents");
  noteWideSection(params, "agents");
  assert.deepEqual([title(), asked], ["Agents", 1]);
  noteWideSection(params, "board");
  assert.deepEqual([title(), asked], ["Issues", 2]);
  // Narrowed to a phone, or closed: back to the params.
  noteWideSection(params, null);
  assert.deepEqual([title(), asked], ["Inbox", 3]);
  stop();
  noteWideSection(params, "prs");
  assert.equal(asked, 3);
  noteWideSection(params, null);
});

test("each screen in Paseo's stack keeps its own section, whatever the order of its params", () => {
  noteWideSection({ section: "inbox", at: "1" }, "working");
  noteWideSection({ section: "inbox", at: "2" }, "search");
  assert.equal(wideSectionOf({ at: "1", section: "inbox" }), "working");
  assert.equal(wideSectionOf({ at: "2", section: "inbox" }), "search");
  assert.equal(wideSectionOf({ section: "inbox" }), undefined);
  noteWideSection({ section: "inbox", at: "1" }, null);
  noteWideSection({ section: "inbox", at: "2" }, null);
});
