import assert from "node:assert/strict";
import { test } from "node:test";
import { emptySession, endSession, onlyScope, scopedSources, showKindChoice, sidebarSearchSession, toggleScope } from "./search-session.ts";

const laptop = { hostId: "laptop", connection: null };
const buildBox = { hostId: "build-box", connection: null };
const buildOps = { hostId: "build-box", connection: "ops" };

test("the sidebar session is shared across installations and Close ends it", () => {
  const session = sidebarSearchSession();
  assert.equal(sidebarSearchSession(), session);
  Object.assign(session, { open: true, text: "retry", scrollY: 120, limits: { laptop: 30 }, highlight: "t:build-box:ops-1", scope: ["build-box"], kind: "tickets" });
  assert.equal(sidebarSearchSession().text, "retry");
  endSession(session);
  assert.deepEqual(sidebarSearchSession(), emptySession());
});

test("a scope searches only the sources it chose, in host order", () => {
  assert.deepEqual(scopedSources([laptop, buildBox], null), { sources: [laptop, buildBox], missing: [] });
  assert.deepEqual(scopedSources([laptop, buildBox], ["build-box"]), { sources: [buildBox], missing: [] });
  // The same host on two connections is two sources.
  assert.deepEqual(scopedSources([laptop, buildOps], ["build-box/ops"]), { sources: [buildOps], missing: [] });
});

test("a chosen source that goes away is reported, never replaced by the others", () => {
  assert.deepEqual(scopedSources([laptop], ["build-box"]), { sources: [], missing: ["build-box"] });
  assert.deepEqual(scopedSources([laptop, buildBox], ["build-box/ops", "laptop"]), { sources: [laptop], missing: ["build-box/ops"] });
});

test("ticking sources: all ticked is every source, and the last one stays", () => {
  const all = ["laptop", "build-box"];
  assert.deepEqual(toggleScope(all, null, "laptop"), ["build-box"]);
  assert.equal(toggleScope(all, ["build-box"], "laptop"), null);
  assert.deepEqual(toggleScope(all, ["build-box"], "build-box"), ["build-box"]);
  // A source no longer on drops out of the choice when another is ticked.
  assert.deepEqual(toggleScope(["laptop", "build-box", "spare"], ["gone"], "build-box"), ["build-box"]);
  assert.deepEqual(onlyScope(all, "build-box"), ["build-box"]);
  assert.equal(onlyScope(["laptop"], "laptop"), null);
});

test("All / Tickets shows when results mix, and while Tickets is chosen", () => {
  assert.equal(showKindChoice("all", 3, 0), false);
  assert.equal(showKindChoice("all", 0, 2), false);
  assert.equal(showKindChoice("all", 3, 2), true);
  assert.equal(showKindChoice("tickets", 0, 0), true);
});

test("a picked row keeps its identity when a slower source lands, and the same key on two sources stays two rows", async () => {
  const { moveHighlight } = await import("./search-model.ts");
  const { sourceKey } = await import("./source-key.ts");
  const row = (source: { hostId: string; connection: string | null }, issueId: string) => `t:${sourceKey(source)}:${issueId}`;
  // Laptop answered; the user moved to its second row.
  const first = [row(laptop, "lum-1"), row(laptop, "lum-20")];
  const picked = moveHighlight(first, null, 0) && moveHighlight(first, first[0], 1);
  assert.equal(picked, row(laptop, "lum-20"));
  // Build box lands late, above and between: the pick stays on the same row.
  const late = [row(buildBox, "ops-1"), row(laptop, "lum-1"), row(buildBox, "ops-20"), row(laptop, "lum-20")];
  assert.equal(moveHighlight(late, picked, 0), picked);
  // One ticket id on two connections of one host: two rows, and the pick names one of them.
  const twin = [row(buildBox, "ops-1"), row(buildOps, "ops-1")];
  assert.notEqual(twin[0], twin[1]);
  assert.equal(moveHighlight(twin, twin[1], 0), twin[1]);
  assert.equal(moveHighlight([...twin].reverse(), twin[1], 0), twin[1]);
});
