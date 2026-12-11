import assert from "node:assert/strict";
import { test } from "node:test";
import { answerObject, applyDelta, applyObjectDelta, DeltaCache, hashText, orderHash } from "./issues-delta.ts";

const card = (id: string, title = id) => ({ id, title });

test("a first answer, or one for a version the server forgot, is the whole list", () => {
  const cache = new DeltaCache("t");
  const cards = [card("a"), card("b")];
  const first = cache.answer("l", cards, null);
  assert.equal(first.full, true);
  assert.deepEqual(first.rows, cards);
  const unknown = cache.answer("l", cards, "t.99");
  assert.equal(unknown.full, true);
  assert.equal(unknown.version, first.version, "nothing changed, so no new version");
});

test("a changed, a new and a removed card come back as a delta the client patches in place", () => {
  const cache = new DeltaCache("t");
  const before = [card("a"), card("b"), card("c")];
  const { version } = cache.answer("l", before, null);
  const after = [card("a", "A!"), card("c"), card("d")];
  const delta = cache.answer("l", after, version);
  assert.equal(delta.full, false);
  assert.deepEqual(delta.rows, [card("a", "A!"), card("d")]);
  assert.deepEqual(delta.removed, ["b"]);
  assert.equal(delta.ids, undefined);
  const patched = applyDelta(before, delta)!;
  assert.deepEqual(patched, after);
  assert.equal(patched[1], before[2], "an unchanged card keeps its identity");
});

test("nothing changed: the client keeps its own array", () => {
  const cache = new DeltaCache("t");
  const cards = [card("a"), card("b")];
  const { version } = cache.answer("l", cards, null);
  const delta = cache.answer("l", [card("a"), card("b")], version);
  assert.deepEqual(delta.rows, []);
  assert.equal(applyDelta(cards, delta), cards);
});

test("a card that moved sends the order, and the client rebuilds in it", () => {
  const cache = new DeltaCache("t");
  const before = [card("a"), card("b"), card("c")];
  const { version } = cache.answer("l", before, null);
  const after = [card("c", "C!"), card("a"), card("b")];
  const delta = cache.answer("l", after, version);
  assert.deepEqual(delta.ids, ["c", "a", "b"]);
  assert.deepEqual(delta.rows, [card("c", "C!")]);
  assert.deepEqual(applyDelta(before, delta), after);
});

test("a client whose copy doesn't match the server's order gets null and asks for everything", () => {
  const cache = new DeltaCache("t");
  const { version } = cache.answer("l", [card("a"), card("b")], null);
  const delta = cache.answer("l", [card("a"), card("b", "B!")], version);
  assert.equal(applyDelta([card("b"), card("a")], delta), null);
  assert.equal(applyDelta([card("a")], { ...delta, ids: ["x"] }), null);
});

test("versions are kept per list, a few deep", () => {
  const cache = new DeltaCache("t");
  const v1 = cache.answer("l", [card("a")], null).version;
  cache.answer("other", [card("z")], null);
  let latest = v1;
  for (let n = 0; n < 4; n++) latest = cache.answer("l", [card("a", `a${n}`)], latest).version;
  assert.equal(cache.answer("l", [card("a", "again")], v1).full, true, "the oldest version is gone");
  assert.equal(cache.answer("l", [card("a", "again")], latest).full, false);
  assert.equal(cache.answer("other", [card("z")], "t.2").full, false);
});

test("hashes are stable", () => {
  assert.equal(hashText("abc"), hashText("abc"));
  assert.notEqual(orderHash(["a", "b"]), orderHash(["b", "a"]));
});

test("an object with a long list: the list as a delta, the rest whole", () => {
  const cache = new DeltaCache("t");
  const root = (id: string, text = id) => ({ root: { id, text }, replies: [] as { id: string }[] });
  const idOf = (thread: { root: { id: string } }) => thread.root.id;
  const first = { threads: [root("a"), root("b")], working: [] as string[] };
  const one = answerObject(cache, "k", first, "threads", null, idOf);
  assert.equal(one.list.full, true);
  assert.deepEqual(applyObjectDelta(undefined, one, "threads", idOf), first);
  const second = { threads: [root("a"), root("b", "edited"), root("c")], working: ["Builder"] };
  const two = answerObject(cache, "k", second, "threads", one.version, idOf);
  assert.deepEqual(two.list.rows, [root("b", "edited"), root("c")]);
  assert.deepEqual(two.rest, { working: ["Builder"] });
  const patched = applyObjectDelta(first, two, "threads", idOf)!;
  assert.deepEqual(patched, second);
  assert.equal(patched.threads[0], first.threads[0]);
  assert.equal(applyObjectDelta(undefined, two, "threads", idOf), null, "a delta with nothing held asks for everything");
});
