import assert from "node:assert/strict";
import { test } from "node:test";
import { findEarlier, idempotencyKey, keyUnsupported, replayed } from "./comment-add.ts";

const me = "u-me";
const comment = (id: string, content: string, created: string, extra: Partial<{ parent_id: string | null; author_id: string; author_type: string }> = {}) => ({
  id,
  content,
  created_at: created,
  parent_id: null,
  author_id: me,
  author_type: "member",
  ...extra,
});

test("a retry without idempotency keys finds the comment an earlier attempt posted", () => {
  const comments = [
    comment("old", "Same text", "2026-01-01T11:00:00Z"),
    comment("other-parent", "Same text", "2026-01-01T12:00:05Z", { parent_id: "root" }),
    comment("someone-else", "Same text", "2026-01-01T12:00:06Z", { author_id: "u-2" }),
    comment("mine", "Same text\n", "2026-01-01T12:00:07Z"),
  ];
  assert.equal(findEarlier(comments, { userId: me, parentId: null, content: "Same text", since: "2026-01-01T12:00:00Z" })?.id, "mine");
  assert.equal(findEarlier(comments, { userId: me, parentId: "root", content: "Same text", since: "2026-01-01T12:00:00Z" })?.id, "other-parent");
  // Posted before the entry was queued (beyond a minute of clock slack): someone said it before.
  assert.equal(findEarlier([comments[0]!], { userId: me, parentId: null, content: "Same text", since: "2026-01-01T12:00:00Z" }), null);
});

test("the CLI's answers: key refused by an old CLI, replay of an earlier attempt", () => {
  assert.equal(keyUnsupported("multica issue comment add failed: unknown flag: --idempotency-key"), true);
  assert.equal(keyUnsupported("multica issue comment add failed: issue not found"), false);
  assert.equal(replayed("Comment was already posted to issue LUM-1 by an earlier attempt; not posted again.\n"), true);
  assert.equal(replayed("Comment added to issue LUM-1.\n"), false);
  assert.equal(idempotencyKey("abc-123"), "paseo-abc-123");
});
