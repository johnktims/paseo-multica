import assert from "node:assert/strict";
import { test } from "node:test";
import type { Thread } from "../shared/contracts.ts";
import { newestCommentId } from "./newest.ts";

const comment = (id: string, createdAt: string) => ({ id, authorName: "a", authorIsAgent: false, content: "", createdAt });

test("finds the newest comment even when it is a reply in an older thread", () => {
  const threads: Thread[] = [
    { root: comment("old-root", "2026-12-01T00:00:00Z"), replies: [comment("late-reply", "2026-12-03T09:00:00Z")] },
    { root: comment("new-root", "2026-12-02T00:00:00Z"), replies: [] },
  ];
  assert.equal(newestCommentId(threads), "late-reply");
});

test("returns null when there are no comments", () => {
  assert.equal(newestCommentId([]), null);
});
