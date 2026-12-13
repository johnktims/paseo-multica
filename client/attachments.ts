import type { Attachment } from "../shared/contracts.ts";

export type FileRef = Pick<Attachment, "id" | "name"> & Partial<Attachment>;
type Part = string | FileRef;
const path = /^\/api\/attachments\/([a-z0-9][a-z0-9-]{0,99})\/download$/i;

// Escape replacements so a filename cannot introduce another Markdown image or link.
function literal(value: string) {
  return value.replace(/[\\[\]*_~`<>|]/g, "\\$&");
}

export function splitBody(text: string, files: Attachment[] = []): { parts: Part[]; row: FileRef[] } {
  if (!text.includes("![") && !text.includes("!file[")) return { parts: [text], row: files };
  const pending = new Map<string, FileRef>(files.map(file => [file.id, file]));
  const placed = new Set<string>();
  const parts: Part[] = [];
  let lines: string[] = [];
  let fence = "";
  let list = false;
  let span = "";
  function flush() {
    if (lines.length) parts.push(lines.join("\n"));
    lines = [];
  }
  for (const line of text.split("\n")) {
    const marker = /^ {0,3}(`{3,}|~{3,})/.exec(line)?.[1];
    if (fence || marker || /^(?:    |\t)/.test(line)) {
      if (!fence) fence = marker ?? "";
      else if (marker?.startsWith(fence) && line.trim() === marker) fence = "";
      lines.push(line);
      continue;
    }
    if (/^ {0,3}(?:[-+*]|\d+[.)])\s/.test(line)) list = true;
    else if (/^\S/.test(line)) list = false;
    if (!line.trim()) span = "";
    let block: FileRef | undefined;
    const rewritten = line.replace(/\\.|`+|!(?:file)?\[([^\]]*)\]\(([^()\n]*(?:\([^()\n]*\)[^()\n]*)*)\)/g,
      (match, label: string, address: string) => {
        if (match.startsWith("`")) {
          if (!span) span = match;
          else if (match === span) span = "";
          return match;
        }
        if (span || !address) return match;
        const id = path.exec(address)?.[1];
        const file = files.find(item => item.id === id || item.aliases?.includes(address))
          ?? (id ? { id, name: label || id } : null);
        if (!file) return /^https?:\/\//i.test(address) ? match : literal(`${label} (${address})`);
        if (!list && line.trim() === match) {
          block = file;
          placed.add(file.id);
          pending.delete(file.id);
          return "";
        }
        if (!placed.has(file.id)) pending.set(file.id, file);
        return literal(file.name);
      });
    if (block) {
      flush();
      parts.push(block);
    } else lines.push(rewritten);
  }
  flush();
  return { parts, row: [...pending.values()] };
}

export function imageType(bytes: Uint8Array): string | null {
  const has = (...values: number[]) => values.every((value, index) => bytes[index] === value);
  const ascii = (start: number, length: number) => String.fromCharCode(...bytes.subarray(start, start + length));
  if (has(137, 80, 78, 71, 13, 10, 26, 10)) return "image/png";
  if (has(255, 216, 255)) return "image/jpeg";
  if (/^GIF8[79]a$/.test(ascii(0, 6))) return "image/gif";
  if (ascii(0, 4) === "RIFF" && ascii(8, 4) === "WEBP") return "image/webp";
  return null;
}

export function imageBox({ width, height }: FileRef) {
  if (!width || !height) return { width: "100%" as const, height: 180 };
  return { width: Math.min(width, 320 * width / height), maxWidth: "100%" as const, aspectRatio: width / height };
}

export function fileError(message: string, host: string) {
  if (/unknown rpc|not found|no handler|not registered|unsupported|does not contribute/i.test(message)) return `${host} needs a plugin update to show files`;
  return message.includes("Too large") ? "Too large to preview" : "Couldn't load";
}
