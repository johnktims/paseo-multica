// Images attached from the plugin's composers (SWE-1658). The device hands each picked or pasted
// image to the host the message goes to as soon as it is picked ("staging"), so the outbox entry
// only carries small ids, the draft survives a reload and Send has nothing large left to move. The
// bytes live under the plugin's data directory, beside local.json:
//   uploads/<id>.bin   the image
//   uploads/<id>.json  its name, type, size and dimensions, and once Multica has it, Multica's id
// so a retry after an unknown outcome reuses the upload instead of attaching the image twice.
// A local (Paseo) connection keeps the files after sending: its comments and chat messages show
// them from here (uploads/sent.json maps a message's id to its files).
// Each staged file belongs to the connection it was staged on: it is read, sent and removed only
// there. uploads/delivered.json keeps which outbox entries went through, per connection, so a retry
// after a lost answer returns the first result even though the staged copy is gone.
import { randomBytes } from "node:crypto";
import { mkdir, readdir, readFile, rename, rm, stat, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { ATTACHMENT_LIMIT, type Attachment, type StagedFile } from "../shared/contracts.ts";
import { connectionKey } from "./connection.ts";
import { dataDir } from "./local-store.ts";

export const STAGE_LIMIT = ATTACHMENT_LIMIT;
// Staged files nobody sent are removed after a week (a draft abandoned on another device).
const STALE_MS = 7 * 24 * 60 * 60 * 1000;
export const NOTE_IMAGES = "This ticket has no agent, and its notes hold text only. Assign an agent to send images, or remove them to add a note.";
export const UNSUPPORTED_IMAGE = "Only PNG, JPEG, GIF and WebP images can be attached.";

export interface StagedMeta extends StagedFile {
  createdAt: string;
  // connectionKey() of the connection it was staged on.
  connection: string;
  // Multica's attachment id once uploaded there (a chat message's files), by connection key.
  uploaded?: Record<string, string>;
}

const uploadsDir = () => join(dataDir(), "uploads");
const metaPath = (id: string) => join(uploadsDir(), `${id}.json`);
const binPath = (id: string) => join(uploadsDir(), `${id}.bin`);
const sentPath = () => join(uploadsDir(), "sent.json");
const deliveredPath = () => join(uploadsDir(), "delivered.json");
const GONE = "An attached image is no longer on this host; remove it and attach it again.";
export const OTHER_CONNECTION = "An attached image was attached for another connection; remove it and attach it again.";

// The image type its first bytes say, whatever the device claimed.
export function sniffImage(bytes: Uint8Array): string | null {
  const at = (offset: number, ...values: number[]) => values.every((value, index) => bytes[offset + index] === value);
  if (at(0, 0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a)) return "image/png";
  if (at(0, 0xff, 0xd8, 0xff)) return "image/jpeg";
  if (at(0, 0x47, 0x49, 0x46, 0x38)) return "image/gif";
  if (at(0, 0x52, 0x49, 0x46, 0x46) && at(8, 0x57, 0x45, 0x42, 0x50)) return "image/webp";
  return null;
}

// Width and height from the header, when it is one we read (PNG, GIF, JPEG); else nothing.
export function imageSize(bytes: Uint8Array, type: string): { width: number; height: number } | null {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  try {
    if (type === "image/png" && bytes.length >= 24) return { width: view.getUint32(16), height: view.getUint32(20) };
    if (type === "image/gif" && bytes.length >= 10) return { width: view.getUint16(6, true), height: view.getUint16(8, true) };
    if (type === "image/jpeg") {
      let offset = 2;
      while (offset + 9 < bytes.length) {
        if (bytes[offset] !== 0xff) return null;
        const marker = bytes[offset + 1]!;
        const length = view.getUint16(offset + 2);
        // Start-of-frame markers (not DHT, JPG or DAC) carry the size.
        if (marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc) return { width: view.getUint16(offset + 7), height: view.getUint16(offset + 5) };
        offset += 2 + length;
      }
    }
  } catch {
    return null;
  }
  return null;
}

// A file name safe to write and show: no folders, no control characters, an image extension.
export function safeName(name: string, type: string): string {
  const ext = { "image/png": "png", "image/jpeg": "jpg", "image/gif": "gif", "image/webp": "webp" }[type] ?? "img";
  const base = name.replace(/^.*[\\/]/, "").replace(/[\u0000-\u001f\u007f]/g, "").replace(/\.[A-Za-z0-9]{1,5}$/, "").trim().slice(0, 80);
  return `${base || "image"}.${ext}`;
}

export function decodeBase64(data: string): Uint8Array {
  const clean = data.replace(/^data:[^,]*,/, "");
  if (!/^[A-Za-z0-9+/\s]*={0,2}\s*$/.test(clean)) throw new Error("The image didn't arrive whole; pick it again.");
  return new Uint8Array(Buffer.from(clean, "base64"));
}

export async function stageFile(input: { name: string; contentType: string; data: string }, now = new Date()): Promise<StagedFile> {
  const bytes = decodeBase64(input.data);
  if (bytes.length === 0) throw new Error("The image is empty.");
  if (bytes.length > STAGE_LIMIT) throw new Error(`Images up to ${STAGE_LIMIT / 1024 / 1024} MB can be attached; this one is ${(bytes.length / 1024 / 1024).toFixed(1)} MB.`);
  const type = sniffImage(bytes);
  if (!type) throw new Error(UNSUPPORTED_IMAGE);
  const id = `up-${now.getTime().toString(36)}-${randomBytes(8).toString("hex")}`;
  const meta: StagedMeta = { id, name: safeName(input.name, type), contentType: type, size: bytes.length, ...(imageSize(bytes, type) ?? {}), createdAt: now.toISOString(), connection: connectionKey() };
  await mkdir(uploadsDir(), { recursive: true });
  await writeFile(binPath(id), bytes);
  await writeAtomic(metaPath(id), JSON.stringify(meta));
  void sweep(now).catch(() => {});
  return fileOf(meta);
}

export function fileOf(meta: StagedMeta): StagedFile {
  const { createdAt: _created, uploaded: _uploaded, connection: _connection, ...file } = meta;
  return file;
}

async function writeAtomic(path: string, text: string) {
  const temp = `${path}.${randomBytes(4).toString("hex")}.tmp`;
  await writeFile(temp, text);
  await rename(temp, path);
}

const STAGED_ID = /^up-[a-z0-9]+-[0-9a-f]{16}$/;

// Only on the connection it was staged on.
export async function readMeta(id: string, connection = connectionKey()): Promise<StagedMeta> {
  if (!STAGED_ID.test(id)) throw new Error(`"${id}" isn't an attached image`);
  let meta: StagedMeta;
  try {
    meta = JSON.parse(await readFile(metaPath(id), "utf8")) as StagedMeta;
  } catch {
    throw new Error(GONE);
  }
  if (meta.connection !== connection) throw new Error(OTHER_CONNECTION);
  return meta;
}

export async function readStaged(id: string, connection = connectionKey()): Promise<{ meta: StagedMeta; bytes: Uint8Array }> {
  const meta = await readMeta(id, connection);
  try {
    return { meta, bytes: new Uint8Array(await readFile(binPath(id))) };
  } catch {
    throw new Error(GONE);
  }
}

export const stagedPath = (id: string) => binPath(id);

export async function rememberUpload(id: string, connection: string, remoteId: string): Promise<void> {
  const meta = await readMeta(id);
  await writeAtomic(metaPath(id), JSON.stringify({ ...meta, uploaded: { ...meta.uploaded, [connection]: remoteId } }));
}

// Sent to Multica: the copy here is no longer needed. Only this connection's files go.
export async function forgetStaged(ids: readonly string[], connection = connectionKey()): Promise<void> {
  const mine = await Promise.all(ids.map((id) => readMeta(id, connection).then(() => id, () => null)));
  await Promise.all(mine.flatMap((id) => (id ? [rm(binPath(id), { force: true }), rm(metaPath(id), { force: true })] : [])));
}

// ---- Delivered outbox entries ----
// What an entry with images posted, by connection, kind ("comment", "chat:<id>") and client id,
// kept for a week: a retry whose first answer was lost finds it before reading any staged file.
interface Delivery {
  id: string;
  at: string;
}
const deliveryKey = (kind: string, clientId: string) => `${connectionKey()}#${kind}#${clientId}`;
let deliveredWrites: Promise<unknown> = Promise.resolve();

async function readDelivered(): Promise<Record<string, Delivery>> {
  try {
    return JSON.parse(await readFile(deliveredPath(), "utf8")) as Record<string, Delivery>;
  } catch {
    return {};
  }
}

export async function findDelivery(kind: string, clientId: string | null | undefined): Promise<string | null> {
  if (!clientId) return null;
  await deliveredWrites;
  return (await readDelivered())[deliveryKey(kind, clientId)]?.id ?? null;
}

export function recordDelivery(kind: string, clientId: string | null | undefined, id: string, now = new Date()): Promise<void> {
  if (!clientId) return Promise.resolve();
  const key = deliveryKey(kind, clientId);
  const next = deliveredWrites.then(async () => {
    const all = await readDelivered();
    for (const [name, item] of Object.entries(all)) if (now.getTime() - Date.parse(item.at) > STALE_MS) delete all[name];
    all[key] = { id, at: now.toISOString() };
    await mkdir(uploadsDir(), { recursive: true });
    await writeAtomic(deliveredPath(), JSON.stringify(all));
  });
  deliveredWrites = next.catch(() => {});
  return next;
}

// A local message's files (its comment or chat message id → the files), kept for showing them.
export async function sentFiles(): Promise<Record<string, Attachment[]>> {
  try {
    return JSON.parse(await readFile(sentPath(), "utf8")) as Record<string, Attachment[]>;
  } catch {
    return {};
  }
}

let sentWrites: Promise<unknown> = Promise.resolve();
export function recordSent(messageId: string, files: StagedFile[]): Promise<void> {
  const next = sentWrites.then(async () => {
    const all = await sentFiles();
    all[messageId] = files.map(({ id, name, contentType, size, width, height }) => ({ id, name, contentType, size, ...(width && height ? { width, height } : {}) }));
    await mkdir(uploadsDir(), { recursive: true });
    await writeAtomic(sentPath(), JSON.stringify(all));
  });
  sentWrites = next.catch(() => {});
  return next;
}

// A message that won't be shown with its files after all (refused, edited back, discarded): its
// record goes, so its files are no longer kept for it.
export function forgetSent(messageId: string): Promise<void> {
  const next = sentWrites.then(async () => {
    const all = await sentFiles();
    if (!(messageId in all)) return;
    delete all[messageId];
    await writeAtomic(sentPath(), JSON.stringify(all));
  });
  sentWrites = next.catch(() => {});
  return next;
}

// Adds the files a local message was sent with.
export function withSentFiles<T extends { id: string; files?: Attachment[] }>(message: T, sent: Record<string, Attachment[]>): T {
  const files = sent[message.id];
  return files?.length && !message.files?.length ? { ...message, files } : message;
}

async function sweep(now: Date): Promise<void> {
  const sent = new Set(Object.values(await sentFiles()).flat().map((file) => file.id));
  for (const name of await readdir(uploadsDir())) {
    const match = /^(up-[a-z0-9]+-[0-9a-f]{16})\.bin$/.exec(name);
    if (!match || sent.has(match[1]!)) continue;
    const info = await stat(join(uploadsDir(), name)).catch(() => null);
    if (info && now.getTime() - info.mtimeMs > STALE_MS) await Promise.all([rm(binPath(match[1]!), { force: true }), rm(metaPath(match[1]!), { force: true })]);
  }
}

// What Paseo's agent send takes: each image's bytes in base64 with its type.
// `connection`: the one the message was sent on (a queued chat message goes later, from a tick).
export async function agentImages(ids: readonly string[] | undefined, connection = connectionKey()): Promise<{ files: StagedFile[]; images: { data: string; mimeType: string }[] }> {
  const files: StagedFile[] = [];
  const images: { data: string; mimeType: string }[] = [];
  for (const id of ids ?? []) {
    const { meta, bytes } = await readStaged(id, connection);
    files.push(fileOf(meta));
    images.push({ data: Buffer.from(bytes).toString("base64"), mimeType: meta.contentType });
  }
  return { files, images };
}

// An agent prompt needs some text: an image-only message says what it carries.
export function promptText(content: string, count: number): string {
  if (content.trim() || count === 0) return content;
  return count === 1 ? "(image attached)" : `(${count} images attached)`;
}

// Paseo refuses image prompts to a provider without the prompt.image capability: at once when the
// agent is idle, or when a queued message's turn starts. Plugins can't ask a provider about it
// beforehand, so a refusal is remembered for the agent and later sends fail before reaching it.
const PROMPT_IMAGE = /prompt\.image/;
const refusedAgents = new Set<string>();

// A send refused because the agent can't take images: the message can go again without them.
export class ImagesRefusedError extends Error {}

export function imagesRefused(who: string): string {
  return `${who} can't take images: its Paseo provider doesn't support image prompts (prompt.image). Edit to remove the images, then send.`;
}

export function checkImagesTaken(agentId: string, who: string, count: number): void {
  if (count > 0 && refusedAgents.has(agentId)) throw new ImagesRefusedError(imagesRefused(who));
}

// Sends; a refusal for images becomes the reason above, remembered for the agent.
export async function sendWithImages(agentId: string, who: string, count: number, send: () => Promise<void>): Promise<void> {
  try {
    await send();
  } catch (error) {
    if (count > 0 && PROMPT_IMAGE.test((error as Error).message ?? "")) {
      refusedAgents.add(agentId);
      throw new ImagesRefusedError(imagesRefused(who));
    }
    throw error;
  }
}

// Why images can't go to this agent, once Paseo has refused them; else null.
export function refusalFor(agentId: string, who: string): string | null {
  return refusedAgents.has(agentId) ? imagesRefused(who) : null;
}

export function forgetRefusals(): void {
  refusedAgents.clear();
}
