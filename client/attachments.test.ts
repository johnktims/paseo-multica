import assert from "node:assert/strict";
import { test } from "node:test";
import { fileError, imageBox, imageType, splitBody as parse } from "./attachments.ts";
import { attachmentRpc, commentsRpc } from "../shared/contracts.ts";

const file = { id: "a", name: "chart.png", size: 30, contentType: "text/plain", width: 640, height: 960 };
const image = "![Chart](/api/attachments/a/download)";
function splitBody(...args: Parameters<typeof parse>) {
  const { parts, row } = parse(...args);
  return [...parts, ...row];
}
const other = { ...file, id: "b", name: "other" };

test("place blocks, keep inline text in context and append unplaced files in order", () => {
  assert.deepEqual(parse(image, [file, other]), { parts: [file], row: [other] });
  assert.deepEqual(splitBody("plain\n\nbody"), ["plain\n\nbody"]);
  assert.deepEqual(splitBody("plain", [other, file]), ["plain", other, file]);
  assert.deepEqual(splitBody("First\n" + image + "\nNext", [file, other]), ["First", file, "Next", other]);
  assert.deepEqual(splitBody(image.replace("!", "!file"), [file]), [file]);
  assert.deepEqual(splitBody(image), [{ id: "a", name: "Chart" }]);
  const alias = { ...file, aliases: ["https://media.test/chart"] };
  assert.deepEqual(splitBody("![Chart](https://media.test/chart)", [alias]), [alias]);
  for (const prefix of ["See ", "- ", "1. ", "| cell | ", "> ", "- item\n  "]) {
    assert.deepEqual(splitBody(prefix + image, [file]), [prefix + "chart.png", file]);
  }
  assert.deepEqual(splitBody("See " + image + " and " + image, [file]), ["See chart.png and chart.png", file]);
  assert.deepEqual(splitBody(image + "\nSee " + image, [file]), [file, "See chart.png"]);
});

test("code and remote images pass through, local paths never become images", () => {
  for (const text of ["    " + image, "`" + image + "`", "```md\n" + image + "\n```", "~~~\n" + image + "\n~~~", "![pic](https://media.test/a.png)", "/tmp/shot.png"]) {
    assert.deepEqual(splitBody(text), [text]);
  }
  for (const address of ["./a.png", "/tmp/a.png", "file:///tmp/a.png"]) {
    assert.deepEqual(splitBody("![pic](" + address + ")"), ["pic (" + address + ")"]);
  }
});

test("signature and layout ignore the declared type", () => {
  assert.equal(imageType(Uint8Array.of(137, 80, 78, 71, 13, 10, 26, 10)), "image/png");
  assert.equal(imageType(Uint8Array.of(255, 216, 255)), "image/jpeg");
  assert.equal(imageType(Buffer.from("GIF89a")), "image/gif");
  assert.equal(imageType(Buffer.from("RIFF0000WEBP")), "image/webp");
  for (const text of ["", "<svg/>", "%PDF", "RIFF"]) assert.equal(imageType(Buffer.from(text)), null);
  assert.deepEqual(imageBox(file), { width: 320 * 640 / 960, maxWidth: "100%", aspectRatio: 640 / 960 });
  assert.equal(imageBox({ ...file, width: 80, height: 100 }).width, 80);
  assert.equal(imageBox({ id: "a", name: "Chart" }).height, 180);
});

test("an older host has no files on comments and no attachment handler", async () => {
  const host = async (name: string, prefix = "No handler for") => {
    if (name === commentsRpc.name) return { threads: [{ root: { id: "root", authorName: "Helper", authorIsAgent: true, content: image, createdAt: "" }, replies: [] }], workingAgents: [], agents: [] };
    throw new Error(`${prefix} ${name}`);
  };
  const { threads } = commentsRpc.output.parse(await host(commentsRpc.name));
  const root = threads[0]!.root;
  assert.deepEqual(splitBody(root.content, root.files), [{ id: "a", name: "Chart" }]);
  for (const prefix of ["No handler for", "Unknown"]) {
    await assert.rejects(host(attachmentRpc.name, prefix), (error: Error) =>
      fileError(error.message, "Desk") === "Desk needs a plugin update to show files");
  }
  assert.equal(fileError("Attachment HTTP 503", "Desk"), "Couldn't load");
});
