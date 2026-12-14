import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import { attachmentNames, imageOnlyBody } from "./comment-add.ts";

const dir = mkdtempSync(join(tmpdir(), "uploads-test-"));
process.env.PASEO_MULTICA_DATA = dir;
after(() => rmSync(dir, { recursive: true, force: true }));
const uploads = await import("./uploads.ts");
const PNG = "iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAIAAAD91JpzAAAAFklEQVR4nGNgYPj/n4GBgYGB4f9/BgAh+QP9ZQlIRAAAAABJRU5ErkJggg==";

test("the type comes from the bytes, whatever the device said", () => {
  assert.equal(uploads.sniffImage(Buffer.from(PNG, "base64")), "image/png");
  assert.equal(uploads.sniffImage(Buffer.from([0xff, 0xd8, 0xff, 0xe0])), "image/jpeg");
  assert.equal(uploads.sniffImage(Buffer.from("GIF89a")), "image/gif");
  assert.equal(uploads.sniffImage(Buffer.from("RIFF0000WEBPVP8 ")), "image/webp");
  assert.equal(uploads.sniffImage(Buffer.from("<svg/>")), null);
});

test("sizes from PNG, GIF and JPEG headers", () => {
  assert.deepEqual(uploads.imageSize(Buffer.from(PNG, "base64"), "image/png"), { width: 2, height: 2 });
  const gif = Buffer.from("GIF89a\x40\x01\xf0\x00", "latin1");
  assert.deepEqual(uploads.imageSize(gif, "image/gif"), { width: 320, height: 240 });
  // SOI, an APP0 of 4 bytes, then SOF0 with height 600 and width 800.
  const jpeg = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x04, 0x00, 0x00, 0xff, 0xc0, 0x00, 0x11, 0x08, 0x02, 0x58, 0x03, 0x20, 0x03]);
  assert.deepEqual(uploads.imageSize(jpeg, "image/jpeg"), { width: 800, height: 600 });
});

test("names lose folders and control characters and get the real type's extension", () => {
  assert.equal(uploads.safeName("C:\\Users\\me\\Desktop\\shot.PNG", "image/png"), "shot.png");
  assert.equal(uploads.safeName("../../etc/passwd", "image/jpeg"), "passwd.jpg");
  assert.equal(uploads.safeName("", "image/gif"), "image.gif");
  assert.equal(uploads.safeName("a\u0000b.png", "image/webp"), "ab.webp");
});

test("staged, read back, remembered as uploaded, then forgotten", async () => {
  const file = await uploads.stageFile({ name: "shot.png", contentType: "image/png", data: `data:image/png;base64,${PNG}` });
  assert.match(file.id, /^up-/);
  assert.deepEqual([file.name, file.size, file.width], ["shot.png", Buffer.from(PNG, "base64").length, 2]);
  assert.equal(Buffer.from((await uploads.readStaged(file.id)).bytes).toString("base64"), PNG);
  await uploads.rememberUpload(file.id, "default", "att-1");
  assert.deepEqual((await uploads.readMeta(file.id)).uploaded, { default: "att-1" });
  await uploads.forgetStaged([file.id]);
  await assert.rejects(uploads.readStaged(file.id), /no longer on this host/);
  await assert.rejects(uploads.readMeta("../local"), /isn't an attached image/);
});

test("refused: not an image, empty, too large, damaged", async () => {
  await assert.rejects(uploads.stageFile({ name: "a.svg", contentType: "image/svg+xml", data: Buffer.from("<svg/>").toString("base64") }), /PNG, JPEG, GIF and WebP/);
  await assert.rejects(uploads.stageFile({ name: "a.png", contentType: "image/png", data: "" }), /empty/);
  const big = Buffer.alloc(uploads.STAGE_LIMIT + 1);
  Buffer.from(PNG, "base64").copy(big);
  await assert.rejects(uploads.stageFile({ name: "a.png", contentType: "image/png", data: big.toString("base64") }), /up to 10 MB/);
  await assert.rejects(uploads.stageFile({ name: "a.png", contentType: "image/png", data: "not base64!" }), /didn't arrive whole/);
});

test("a local message's files are remembered by its id and added to it", async () => {
  await uploads.recordSent("agent-1-paseo-x", [{ id: "up-1-0000000000000000", name: "a.png", contentType: "image/png", size: 3 }]);
  const sent = await uploads.sentFiles();
  assert.deepEqual(uploads.withSentFiles({ id: "agent-1-paseo-x" } as { id: string; files?: import("../shared/contracts.ts").Attachment[] }, sent).files?.map((file) => file.name), ["a.png"]);
  assert.equal(uploads.withSentFiles({ id: "other" } as { id: string; files?: import("../shared/contracts.ts").Attachment[] }, sent).files, undefined);
  assert.equal(uploads.promptText("", 2), "(2 images attached)");
  assert.equal(uploads.promptText("Look", 2), "Look");
});

test("attached names are unique in the folder, and image-only text places each one", () => {
  assert.deepEqual(attachmentNames(["image.png", "image.png", "Image.png", "chart.png"]), ["image.png", "image-2.png", "Image-3.png", "chart.png"]);
  assert.equal(imageOnlyBody([{ name: "a].png", url: "./a.png" }, { name: "b.png", url: "/api/attachments/x/download" }]), "![a.png](./a.png)\n\n![b.png](/api/attachments/x/download)");
});
