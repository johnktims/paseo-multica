// Files uploaded to the fake (SWE-1658): `POST /api/upload-file` and `issue comment add --attachment`
// store them here, beside the state file (uploads/<id>.bin), with the record Multica answers with in
// the workspace's state (`uploads`). The download route serves them like the fixtures' files.
// `upload-control.json` beside the state file, read on every upload: `{"fail": true}` refuses it
// (HTTP 503 or a CLI error), `{"times": n}` limits that to the next n uploads, `{"delayMs": n}` waits.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { statePath } from "./store.mjs";

const dir = () => join(dirname(statePath()), "uploads");
const controlPath = () => join(dirname(statePath()), "upload-control.json");

export function uploadControl() {
  const path = controlPath();
  let control = {};
  try {
    control = existsSync(path) ? JSON.parse(readFileSync(path, "utf8")) : {};
  } catch {
    return {};
  }
  if (control.fail && typeof control.times === "number") {
    const left = control.times - 1;
    writeFileSync(path, JSON.stringify(left > 0 ? { ...control, times: left } : {}));
  }
  return control;
}

function sniff(bytes) {
  if (bytes.subarray(0, 8).equals(Buffer.from("89504e470d0a1a0a", "hex"))) return { type: "image/png", width: bytes.readUInt32BE(16), height: bytes.readUInt32BE(20) };
  if (bytes[0] === 0xff && bytes[1] === 0xd8) return { type: "image/jpeg" };
  if (bytes.subarray(0, 4).toString("latin1") === "GIF8") return { type: "image/gif", width: bytes.readUInt16LE(6), height: bytes.readUInt16LE(8) };
  if (bytes.subarray(0, 4).toString("latin1") === "RIFF" && bytes.subarray(8, 12).toString("latin1") === "WEBP") return { type: "image/webp" };
  return { type: "application/octet-stream" };
}

// Stores the bytes and adds the record to `state.uploads`; returns the record.
export function saveUpload(state, bytes, filename, nextId, uploader = { type: "member", id: state.me }) {
  const id = nextId(state, "a7");
  mkdirSync(dir(), { recursive: true });
  writeFileSync(join(dir(), `${id}.bin`), bytes);
  const found = sniff(bytes);
  const path = `/api/attachments/${id}/download`;
  const record = {
    id, workspace_id: state.workspace_id, issue_id: null, comment_id: null, chat_session_id: null, chat_message_id: null,
    uploader_type: uploader.type, uploader_id: uploader.id, filename, url: `/uploads/workspaces/${state.workspace_id}/${id}`, download_url: path, markdown_url: path,
    content_type: found.type, size_bytes: bytes.length, created_at: new Date().toISOString(),
    ...(found.width ? { width: found.width, height: found.height } : {}),
  };
  (state.uploads ??= []).push(record);
  return record;
}

export function readUpload(id) {
  const path = join(dir(), `${id}.bin`);
  return /^[\w-]+$/.test(id) && existsSync(path) ? readFileSync(path) : null;
}

// Binds uploaded files to a comment or chat message, as Multica does with `attachment_ids`.
export function bindUploads(state, ids, owner) {
  const records = [];
  for (const id of ids ?? []) {
    const record = (state.uploads ?? []).find((item) => item.id === id);
    if (!record) throw Object.assign(new Error(`attachment ${id} not found`), { status: 400 });
    Object.assign(record, owner);
    records.push({ ...record });
  }
  return records;
}

// The one file in a multipart/form-data body, field "file".
export function parseMultipart(body, contentType) {
  const boundary = /boundary=(?:"([^"]+)"|([^;]+))/.exec(contentType ?? "");
  if (!boundary) return null;
  const marker = Buffer.from(`--${boundary[1] ?? boundary[2]}`);
  let start = body.indexOf(marker);
  while (start !== -1) {
    const headEnd = body.indexOf("\r\n\r\n", start);
    if (headEnd === -1) return null;
    const head = body.subarray(start + marker.length, headEnd).toString("utf8");
    const next = body.indexOf(marker, headEnd);
    if (next === -1) return null;
    if (/name="file"/.test(head)) {
      const filename = /filename="([^"]*)"/.exec(head)?.[1] ?? "file";
      return { filename, bytes: body.subarray(headEnd + 4, next - 2) };
    }
    start = next;
  }
  return null;
}
