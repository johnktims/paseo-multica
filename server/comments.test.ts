import assert from "node:assert/strict";
import { test } from "node:test";
import { buildThreads } from "./comments.ts";

const comment = (id: string, parentId: string | null, createdAt: string) => ({
  id,
  parent_id: parentId,
  created_at: createdAt,
});

test("puts nested replies under their root thread in time order", () => {
  const threads = buildThreads([
    comment("reply-to-reply", "reply", "2026-12-03T03:00:00Z"),
    comment("root-b", null, "2026-12-03T02:30:00Z"),
    comment("reply", "root-a", "2026-12-03T02:00:00Z"),
    comment("root-a", null, "2026-12-03T01:00:00Z"),
  ]);
  assert.deepEqual(
    threads.map((thread) => [thread.root.id, thread.replies.map((reply) => reply.id)]),
    [
      ["root-a", ["reply", "reply-to-reply"]],
      ["root-b", []],
    ],
  );
});

test("treats a reply whose parent is missing as its own thread", () => {
  const threads = buildThreads([comment("orphan", "deleted", "2026-12-03T01:00:00Z")]);
  assert.deepEqual(threads.map((thread) => thread.root.id), ["orphan"]);
});
