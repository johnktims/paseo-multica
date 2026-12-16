import assert from "node:assert/strict";
import { test } from "node:test";
import { createPartCollector, FRAME_PART, holdDraft, imagesLabel, isDraftHeld, releaseDraft, readyFiles, refusal, sendState, sizeLabel, stageError, type PendingImage } from "./pending-images.ts";

const image = (state: PendingImage["state"], id = "up-1"): PendingImage => ({ key: id, name: "a.png", size: 10, contentType: "image/png", preview: null, state, error: state === "failed" ? "no" : null, staged: state === "ready" ? { id, name: "a.png", contentType: "image/png", size: 10 } : null });

test("Send goes with text or a ready image, never while one uploads or failed", () => {
  assert.deepEqual(sendState("", []), { canSend: false, waiting: false, failed: false });
  assert.equal(sendState("hi", []).canSend, true);
  assert.equal(sendState("", [image("ready")]).canSend, true);
  assert.deepEqual(sendState("hi", [image("ready"), image("staging")]), { canSend: false, waiting: true, failed: false });
  assert.deepEqual(sendState("hi", [image("failed")]), { canSend: false, waiting: false, failed: true });
  assert.deepEqual(readyFiles([image("ready", "up-a"), image("staging"), image("ready", "up-b")]).map((file) => file.id), ["up-a", "up-b"]);
});

test("refused on the device: type, size, empty, count", () => {
  assert.equal(refusal({ name: "a.png", type: "image/png", size: 10 }, 0), null);
  assert.match(refusal({ name: "a.svg", type: "image/svg+xml", size: 10 }, 0)!, /isn't a PNG, JPEG, GIF or WebP/);
  assert.match(refusal({ name: "big.png", type: "image/png", size: 11 * 1024 * 1024 }, 0)!, /11\.0 MB; images up to 10 MB/);
  assert.match(refusal({ name: "e.png", type: "image/png", size: 0 }, 0)!, /empty/);
  assert.match(refusal({ name: "a.png", type: "image/png", size: 10 }, 10)!, /At most 10 images/);
});

test("staging errors say what to do", () => {
  assert.equal(stageError("Request failed: Unknown plugin RPC multica.attachment.stage requestType=x", "Build box"), "Build box needs a plugin update to take images");
  assert.equal(stageError("Multica isn't reachable on this host", "Laptop"), "Laptop isn't connected; Retry when it is");
  assert.equal(stageError("Only PNG, JPEG, GIF and WebP images can be attached.", "Laptop"), "Only PNG, JPEG, GIF and WebP images can be attached.");
});

test("labels", () => {
  assert.equal(imagesLabel(1), "1 image");
  assert.equal(imagesLabel(3), "3 images");
  assert.equal(sizeLabel(2048), "2 KB");
  assert.equal(sizeLabel(3 * 1024 * 1024), "3.0 MB");
});

test("an image sent in pieces comes back whole once, in any order", () => {
  const parts = createPartCollector();
  const data = "A".repeat(FRAME_PART) + "B".repeat(FRAME_PART) + "C".repeat(10);
  const piece = (index: number, id = "x") => ({ type: "part", id, index, count: 3, name: "pasted-image.png", fileType: "image/png", size: 7, data: data.slice(index * FRAME_PART, (index + 1) * FRAME_PART) });
  assert.equal(parts.add(piece(2)), null);
  assert.equal(parts.add(piece(0)), null);
  assert.equal(parts.add(piece(0)), null);
  const image = parts.add(piece(1));
  assert.deepEqual(image && { ...image, data: image.data.length }, { name: "pasted-image.png", type: "image/png", size: 7, data: data.length });
  assert.equal(image!.data, data);
  assert.equal(parts.size, 0);
  // Nothing more for that id, and a different count or a bad index is ignored.
  assert.equal(parts.add(piece(1)), null);
  assert.equal(parts.add({ ...piece(0, "y"), count: 0 }), null);
  assert.equal(parts.add({ ...piece(0, "y"), index: 3 }), null);
  assert.equal(parts.add({ ...piece(0, "y"), data: 5 }), null);
});

test("a partial image is forgotten after a minute", () => {
  let clock = 0;
  const parts = createPartCollector(() => clock);
  parts.add({ id: "old", index: 0, count: 2, data: "a" });
  clock = 61_000;
  parts.add({ id: "new", index: 0, count: 2, data: "b" });
  assert.equal(parts.size, 1);
  assert.equal(parts.add({ id: "old", index: 1, count: 2, data: "c" }), null);
});

test("a busy frame holds its composer open for at most a minute", () => {
  assert.equal(isDraftHeld("reply-x"), false);
  holdDraft("reply-x", 1_000);
  assert.equal(isDraftHeld("reply-x", 30_000), true);
  assert.equal(isDraftHeld("reply-x", 61_001), false);
  holdDraft("reply-x");
  releaseDraft("reply-x");
  assert.equal(isDraftHeld("reply-x"), false);
});
