import assert from "node:assert/strict";
import { test } from "node:test";
import { imagesLabel, readyFiles, refusal, sendState, sizeLabel, stageError, type PendingImage } from "./pending-images.ts";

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
