import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import { dataDir, newDraftId, parseStore, readStore, resetStoreCache, storePath, updateStore } from "./local-store.ts";

const dir = mkdtempSync(join(tmpdir(), "local-store-test-"));
after(() => rmSync(dir, { recursive: true, force: true }));

test("the store lives in the plugin's data directory under the daemon's home", () => {
  assert.equal(dataDir({ PASEO_MULTICA_DATA: "/srv/data" }), "/srv/data");
  assert.equal(dataDir({ PASEO_HOME: "/srv/paseo" }), join("/srv/paseo", "plugin-data", "multica"));
  assert.equal(dataDir({ PASEO_HOME: "relative", PASEO_MULTICA_DATA: "also-relative" }).endsWith(join(".paseo", "plugin-data", "multica")), true);
  assert.equal(storePath({ PASEO_MULTICA_DATA: "/srv/data" }), join("/srv/data", "local.json"));
});

test("parse: keeps what is valid and drops the rest", () => {
  assert.deepEqual(parseStore("not json"), { version: 1, drafts: [], archived: [], pinnedProjects: [], inbox: {}, chats: [] });
  const parsed = parseStore(
    JSON.stringify({
      drafts: [{ id: "draft-a", key: "LW-9", title: "Ok", projectId: "prj_1" }, { id: "draft-b", title: "No key" }, null],
      archived: [{ workspaceId: "wks_1", title: "Gone" }, { title: "No id" }],
      pinnedProjects: ["prj-1", 3],
      inbox: { "wks-1": { read: "e1", snoozed: { event: "e1", until: "2026-03-03T00:00:00.000Z" }, junk: 1 }, "wks-2": { read: 3 }, "wks-3": null },
    }),
  );
  assert.deepEqual(parsed.inbox, { "wks-1": { read: "e1", snoozed: { event: "e1", until: "2026-03-03T00:00:00.000Z" } } });
  assert.deepEqual(parsed.drafts, [{ id: "draft-a", key: "LW-9", title: "Ok", projectId: "prj_1", labels: [], notes: [] }]);
  assert.equal(parsed.archived.length, 1);
  assert.deepEqual(parsed.pinnedProjects, ["prj-1"]);
});

test("parse: chats keep their read mark, archive and waiting messages (issue #106)", () => {
  const parsed = parseStore(
    JSON.stringify({
      chats: [
        { agentId: "a-1", createdAt: "2026-03-02T09:00:00.000Z", readThrough: "2026-03-02T09:05:00.000Z", pending: [{ id: "paseo-1", text: "Next", at: "2026-03-02T09:06:00.000Z" }, { id: 2 }] },
        { agentId: "a-2", archivedAt: "2026-03-03T09:00:00.000Z" },
        { createdAt: "no agent" },
        null,
      ],
    }),
  );
  assert.deepEqual(parsed.chats, [
    { agentId: "a-1", createdAt: "2026-03-02T09:00:00.000Z", readThrough: "2026-03-02T09:05:00.000Z", pending: [{ id: "paseo-1", text: "Next", at: "2026-03-02T09:06:00.000Z" }] },
    { agentId: "a-2", createdAt: "", archivedAt: "2026-03-03T09:00:00.000Z", pending: [] },
  ]);
});

test("updates run one at a time and are saved to disk", async () => {
  process.env.PASEO_MULTICA_DATA = join(dir, "data");
  resetStoreCache();
  const now = "2026-03-02T09:00:00.000Z";
  await Promise.all(
    [1, 2, 3].map((n) =>
      updateStore((data) => {
        data.drafts.push({ id: `draft-${n}`, key: `LW-${n}`, projectId: "prj_1", title: `Draft ${n}`, labels: [], notes: [], createdAt: now, updatedAt: now });
      }),
    ),
  );
  assert.deepEqual((await readStore()).drafts.map((draft) => draft.key), ["LW-1", "LW-2", "LW-3"]);
  const onDisk = JSON.parse(readFileSync(storePath(), "utf8"));
  assert.equal(onDisk.drafts.length, 3);
  // A failed change saves nothing and doesn't block the next one.
  await assert.rejects(
    updateStore((data) => {
      data.drafts = [];
      throw new Error("no");
    }),
  );
  assert.equal((await readStore()).drafts.length, 3);
  resetStoreCache();
  assert.equal((await readStore()).drafts.length, 3);
});

test("draft ids", () => {
  assert.match(newDraftId(), /^draft-[a-z0-9]{12}$/);
  assert.equal(newDraftId(() => 0), "draft-aaaaaaaaaaaa");
});
