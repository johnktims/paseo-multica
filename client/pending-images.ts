// Images waiting in a composer (SWE-1658). Picking or pasting one hands it at once to the host the
// message will go to (attachmentStageRpc), so Send only names ids; meanwhile the composer shows it
// as a thumbnail with its progress, an error with Retry, or Remove. Kept per draft on globalThis,
// like the text (drafts.ts): it survives leaving the screen, a rotation and the host picker, and the
// outbox's Edit puts a failed message's images back. Only for this app session; the staged copies on
// the host are swept after a week.
import { MAX_FILES, STAGED_IMAGE_TYPES, type StagedFile } from "../shared/contracts.ts";
import { unknownRpc } from "./plugin-update-model.ts";

export const IMAGE_LIMIT = 10 * 1024 * 1024;

export interface PickedImage {
  name: string;
  type: string;
  size: number;
  // The bytes as base64 (no data: prefix).
  data: string;
}

// Composers kept open while an attach or paste frame is busy (SWE-1679): a reply box with no text
// closes shortly after it loses focus, and a tap on a frame takes the focus before the clipboard read,
// the system's Paste menu or the picker has delivered anything. A hold lapses after a minute.
const HOLDS = Symbol.for("paseo-plugin-multica.composer-holds.v1");
function holds(): Map<string, number> {
  const scope = globalThis as unknown as Record<symbol, Map<string, number> | undefined>;
  return (scope[HOLDS] ??= new Map());
}
export function holdDraft(draftKey: string, now = Date.now()) {
  holds().set(draftKey, now);
}
export function releaseDraft(draftKey: string) {
  holds().delete(draftKey);
}
export function isDraftHeld(draftKey: string, now = Date.now()): boolean {
  const at = holds().get(draftKey);
  return at !== undefined && now - at < 60_000;
}

// The largest piece of an image's base64 one frame message carries. Paseo's HtmlFrame drops a page
// message over 4 MB (on iOS and Android as on the web), so the frames send a bigger image in pieces
// of this size, with room left for the rest of the message.
export const FRAME_PART = 2 * 1024 * 1024;

// Joins the pieces of images a frame sent (SWE-1679): `add` takes each "part" message and returns the
// image once every piece has come, else null. Malformed pieces are ignored; a partial image is
// forgotten after a minute.
export function createPartCollector(now: () => number = Date.now) {
  const pending = new Map<string, { parts: (string | undefined)[]; got: number; at: number }>();
  return {
    add(value: Record<string, unknown>): PickedImage | null {
      const { id, index, count, data } = value;
      if (typeof id !== "string" || typeof index !== "number" || typeof count !== "number" || typeof data !== "string") return null;
      if (!Number.isInteger(index) || !Number.isInteger(count) || count < 1 || count > 16 || index < 0 || index >= count) return null;
      for (const [key, entry] of pending) if (now() - entry.at > 60_000) pending.delete(key);
      const entry = pending.get(id) ?? { parts: new Array<string | undefined>(count), got: 0, at: now() };
      if (entry.parts.length !== count) return null;
      if (entry.parts[index] === undefined) entry.got += 1;
      entry.parts[index] = data;
      pending.set(id, entry);
      if (entry.got < count) return null;
      pending.delete(id);
      return {
        name: typeof value.name === "string" ? value.name.slice(0, 200) : "",
        type: typeof value.fileType === "string" ? value.fileType : "",
        size: typeof value.size === "number" ? value.size : 0,
        data: entry.parts.join(""),
      };
    },
    get size() {
      return pending.size;
    },
  };
}

export interface PendingImage {
  key: string;
  name: string;
  size: number;
  contentType: string;
  // A data: URI for the thumbnail; null when only the staged copy is known (put back by Edit).
  preview: string | null;
  state: "staging" | "ready" | "failed";
  error: string | null;
  staged: StagedFile | null;
}

// Refused before it leaves the device: the reason, or null to stage it.
export function refusal(image: Pick<PickedImage, "type" | "size" | "name">, already: number): string | null {
  if (already >= MAX_FILES) return `At most ${MAX_FILES} images go with one message.`;
  if (!(STAGED_IMAGE_TYPES as readonly string[]).includes(image.type)) return `${image.name || "That file"} isn't a PNG, JPEG, GIF or WebP image.`;
  if (image.size > IMAGE_LIMIT) return `${image.name || "That image"} is ${(image.size / 1024 / 1024).toFixed(1)} MB; images up to ${IMAGE_LIMIT / 1024 / 1024} MB can be attached.`;
  if (image.size === 0) return `${image.name || "That image"} is empty.`;
  return null;
}

// What the composer says when staging failed: an older plugin on the host gets an update hint.
export function stageError(message: string, host: string): string {
  const text = message.replace(/^Request failed:\s*/i, "").replace(/\s*requestType=\S+(\s+code=\S+)?\s*$/, "").trim();
  if (unknownRpc(text)) return `${host} needs a plugin update to take images`;
  if (/not connected|isn't reachable|offline|disconnected/i.test(text)) return `${host} isn't connected; Retry when it is`;
  return text || "Couldn't attach it";
}

// Whether Send may go: text or at least one ready image, and nothing still uploading or failed.
export function sendState(text: string, images: readonly PendingImage[]): { canSend: boolean; waiting: boolean; failed: boolean } {
  const waiting = images.some((image) => image.state === "staging");
  const failed = images.some((image) => image.state === "failed");
  const ready = images.some((image) => image.state === "ready");
  return { canSend: (text.trim().length > 0 || ready) && !waiting && !failed, waiting, failed };
}

export function readyFiles(images: readonly PendingImage[]): StagedFile[] {
  return images.flatMap((image) => (image.state === "ready" && image.staged ? [image.staged] : []));
}

// A short line for a message's images ("2 images").
export function imagesLabel(count: number): string {
  return count === 1 ? "1 image" : `${count} images`;
}

export function sizeLabel(size: number): string {
  if (size < 1024) return `${size} B`;
  if (size < 1024 ** 2) return `${Math.round(size / 1024)} KB`;
  return `${(size / 1024 ** 2).toFixed(1)} MB`;
}
