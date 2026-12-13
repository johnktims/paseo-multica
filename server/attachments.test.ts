import assert from "node:assert/strict";
import { test } from "node:test";
import { createServer, type Server } from "node:http";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { ATTACHMENT_LIMIT, attachmentRpc } from "../shared/contracts.ts";
import { DEFAULT_LOCAL_CONNECTION, withConnection } from "./connection.ts";
import { downloadAttachment } from "./api.ts";

async function listen(server: Server) {
  await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  assert.ok(address && typeof address !== "string");
  return "http://127.0.0.1:" + address.port;
}

test("downloads are scoped, bounded and never forward credentials to storage", async t => {
  assert.equal(attachmentRpc.input.safeParse({ attachmentId: "../file" }).success, false);
  await assert.rejects(withConnection(DEFAULT_LOCAL_CONNECTION, () => downloadAttachment("file")), /local/);
  const dir = mkdtempSync(join(tmpdir(), "attachment-"));
  const storage = createServer((req, res) => {
    assert.equal(req.headers.authorization, undefined);
    assert.equal(req.headers["x-workspace-id"], undefined);
    res.end(Buffer.from([0, 255]));
  });
  const origin = await listen(storage);
  const api = createServer((req, res) => {
    assert.equal(req.headers.authorization, "Bearer sample");
    assert.equal(req.headers["x-workspace-id"], "ws");
    switch (req.url) {
      case "/api/attachments/redirect/download":
        return res.writeHead(302, { Location: origin + "/blob" }).end();
      case "/api/attachments/length/download":
        res.writeHead(200, { "Content-Length": ATTACHMENT_LIMIT + 1 });
        return res.flushHeaders();
      case "/api/attachments/stream/download":
        res.write(Buffer.alloc(ATTACHMENT_LIMIT));
        return res.end("!");
      case "/api/attachments/loop/download":
        return res.writeHead(307, { Location: req.url }).end();
      case "/api/attachments/path/download":
        return res.writeHead(301, { Location: "file:///tmp/sample" }).end();
      default:
        return res.writeHead(403).end();
    }
  });
  t.after(() => {
    storage.close();
    api.close();
    rmSync(dir, { recursive: true, force: true });
  });
  process.env.PASEO_MULTICA_CONFIG = join(dir, "config.json");
  writeFileSync(process.env.PASEO_MULTICA_CONFIG, JSON.stringify({ server_url: await listen(api), token: "sample", workspace_id: "ws" }));
  assert.deepEqual(await downloadAttachment("redirect"), Uint8Array.of(0, 255));
  for (const id of ["length", "stream"]) await assert.rejects(downloadAttachment(id), /Too large/);
  await assert.rejects(downloadAttachment("loop"), /Too many/);
  await assert.rejects(downloadAttachment("path"), /Invalid/);
  await assert.rejects(downloadAttachment("refused"), /403/);
});
