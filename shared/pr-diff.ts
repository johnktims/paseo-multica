// Pure diff logic for the PR review screen: parsing `gh pr diff`, placing review threads,
// line-range selection, split-view pairing, context expansion and suggestion blocks.
// Shared so the server can parse and trim, and the client can lay rows out, with one set of tests.

export type LineKind = "add" | "del" | "ctx";
export type Side = "LEFT" | "RIGHT";

export interface PatchLine {
  kind: LineKind;
  old: number | null;
  new: number | null;
  // The line without its leading "+", "-" or " ".
  text: string;
}

export interface Hunk {
  oldStart: number;
  oldLines: number;
  newStart: number;
  newLines: number;
  // What follows the second @@ (often the enclosing function).
  section: string;
  lines: PatchLine[];
}

export interface PatchFile {
  path: string;
  oldPath: string | null;
  status: "added" | "deleted" | "renamed" | "modified";
  binary: boolean;
  additions: number;
  deletions: number;
  hunks: Hunk[];
  // True when lines were left out to keep the payload small.
  truncated: boolean;
}

const HUNK = /^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@ ?(.*)$/;

function unquote(path: string): string {
  return path.startsWith('"') && path.endsWith('"') ? path.slice(1, -1).replace(/\\(.)/g, "$1") : path;
}

export function parsePatch(text: string): PatchFile[] {
  const files: PatchFile[] = [];
  let file: PatchFile | null = null;
  let hunk: Hunk | null = null;
  let oldNo = 0;
  let newNo = 0;
  for (const line of text.split("\n")) {
    if (line.startsWith("diff --git ")) {
      const match = /^diff --git a\/(.+) b\/(.+)$/.exec(line);
      file = { path: unquote(match?.[2] ?? line), oldPath: null, status: "modified", binary: false, additions: 0, deletions: 0, hunks: [], truncated: false };
      hunk = null;
      files.push(file);
      continue;
    }
    if (!file) continue;
    if (!hunk) {
      if (line.startsWith("new file")) file.status = "added";
      else if (line.startsWith("deleted file")) file.status = "deleted";
      else if (line.startsWith("rename from ")) {
        file.status = "renamed";
        file.oldPath = unquote(line.slice("rename from ".length));
      } else if (line.startsWith("rename to ")) file.path = unquote(line.slice("rename to ".length));
      else if (line.startsWith("Binary files") || line.startsWith("GIT binary patch")) file.binary = true;
      else if (line.startsWith("--- ") && line !== "--- /dev/null" && file.status === "deleted") file.path = unquote(line.slice(4).replace(/^a\//, ""));
      else if (line.startsWith("+++ ") && line !== "+++ /dev/null") file.path = unquote(line.slice(4).replace(/^b\//, ""));
    }
    const header = HUNK.exec(line);
    if (header) {
      oldNo = Number(header[1]);
      newNo = Number(header[3]);
      hunk = {
        oldStart: oldNo,
        oldLines: header[2] === undefined ? 1 : Number(header[2]),
        newStart: newNo,
        newLines: header[4] === undefined ? 1 : Number(header[4]),
        section: header[5] ?? "",
        lines: [],
      };
      file.hunks.push(hunk);
      continue;
    }
    if (!hunk) continue;
    if (line.startsWith("+")) {
      hunk.lines.push({ kind: "add", old: null, new: newNo++, text: line.slice(1) });
      file.additions++;
    } else if (line.startsWith("-")) {
      hunk.lines.push({ kind: "del", old: oldNo++, new: null, text: line.slice(1) });
      file.deletions++;
    } else if (line.startsWith(" ")) hunk.lines.push({ kind: "ctx", old: oldNo++, new: newNo++, text: line.slice(1) });
    // "\ No newline at end of file" and anything else are not lines of the file.
  }
  return files;
}

export const LOCKFILE = /(^|\/)(pnpm-lock\.yaml|package-lock\.json|yarn\.lock|go\.sum|Cargo\.lock|poetry\.lock|uv\.lock|\.terraform\.lock\.hcl)$/;

// Caps what goes to the phone: per file, and over the whole PR. Counts stay whole.
export function trimPatch(files: PatchFile[], fileLines: number, totalLines: number): { files: PatchFile[]; truncated: boolean } {
  let budget = totalLines;
  let truncated = false;
  const out = files.map((file) => {
    let left = Math.max(0, Math.min(LOCKFILE.test(file.path) ? 200 : fileLines, budget));
    const hunks: Hunk[] = [];
    let cut = false;
    for (const hunk of file.hunks) {
      if (left <= 0) {
        cut = true;
        break;
      }
      if (hunk.lines.length > left) {
        hunks.push({ ...hunk, lines: hunk.lines.slice(0, left) });
        left = 0;
        cut = true;
        break;
      }
      hunks.push(hunk);
      left -= hunk.lines.length;
    }
    const used = hunks.reduce((sum, hunk) => sum + hunk.lines.length, 0);
    budget -= used;
    truncated ||= cut;
    return { ...file, hunks, truncated: cut };
  });
  return { files: out, truncated };
}

// ---- Review threads ----

export interface ThreadAnchor {
  id: string;
  path: string;
  // null when GitHub can no longer place the thread on the current diff (outdated).
  line: number | null;
  startLine: number | null;
  originalLine: number | null;
  originalStartLine: number | null;
  side: Side;
  isOutdated: boolean;
}

export function lineKey(side: Side, line: number): string {
  return `${side}:${line}`;
}

// The key of the diff line a thread sits under, or null when it has no line in this diff.
export function anchorKey(file: PatchFile, thread: ThreadAnchor): string | null {
  if (thread.isOutdated || thread.line === null) return null;
  for (const hunk of file.hunks) {
    for (const line of hunk.lines) {
      if (thread.side === "RIGHT" && line.new === thread.line && line.kind !== "del") return lineKey("RIGHT", thread.line);
      if (thread.side === "LEFT" && line.old === thread.line && line.kind !== "add") return lineKey("LEFT", thread.line);
    }
  }
  return null;
}

// Splits a file's threads into those shown under a line (by line key) and those shown at the top
// of the file: outdated ones and any whose line is outside the loaded diff.
export function placeThreads<T extends ThreadAnchor>(file: PatchFile, threads: T[]): { inline: Map<string, T[]>; detached: T[] } {
  const inline = new Map<string, T[]>();
  const detached: T[] = [];
  for (const thread of threads) {
    if (thread.path !== file.path) continue;
    const key = anchorKey(file, thread);
    if (key === null) detached.push(thread);
    else inline.set(key, [...(inline.get(key) ?? []), thread]);
  }
  return { inline, detached };
}

// The key a ctx/add/del line is commented on in a unified view: deletions on the left, the rest on the right.
export function sideOf(line: PatchLine): { side: Side; line: number } {
  return line.kind === "del" ? { side: "LEFT", line: line.old! } : { side: "RIGHT", line: line.new! };
}

// ---- Line selection ----

export interface LineSelection {
  path: string;
  side: Side;
  start: number;
  end: number;
}

// Tapping a line selects it; with `extend` (shift-click, long-press then tap, or a drag) the
// selection grows from the current anchor to the tapped line, when both are in the same file,
// on the same side and in the same hunk, as GitHub requires. Tapping the only selected line clears it.
export function selectLine(
  current: LineSelection | null,
  file: PatchFile,
  tapped: { side: Side; line: number },
  extend: boolean,
): LineSelection | null {
  if (current && current.path === file.path && current.side === tapped.side && extend) {
    const anchor = current.start;
    const start = Math.min(anchor, tapped.line);
    const end = Math.max(anchor, tapped.line);
    const range = { path: file.path, side: tapped.side, start, end };
    if (sameHunk(file, range)) return range;
  }
  if (current && !extend && current.path === file.path && current.side === tapped.side && current.start === tapped.line && current.end === tapped.line) return null;
  return { path: file.path, side: tapped.side, start: tapped.line, end: tapped.line };
}

function hunkIndexOf(file: PatchFile, side: Side, line: number): number {
  return file.hunks.findIndex((hunk) =>
    hunk.lines.some((l) => (side === "RIGHT" ? l.kind !== "del" && l.new === line : l.kind !== "add" && l.old === line)),
  );
}

export function sameHunk(file: PatchFile, range: LineSelection): boolean {
  const a = hunkIndexOf(file, range.side, range.start);
  return a >= 0 && a === hunkIndexOf(file, range.side, range.end);
}

export function isSelected(selection: LineSelection | null, path: string, side: Side, line: number): boolean {
  return selection !== null && selection.path === path && selection.side === side && line >= selection.start && line <= selection.end;
}

// The text of the selected lines, for a suggestion template.
export function selectedText(file: PatchFile, range: LineSelection): string[] {
  const out: string[] = [];
  for (const hunk of file.hunks) {
    for (const line of hunk.lines) {
      const no = range.side === "RIGHT" ? (line.kind !== "del" ? line.new : null) : line.kind !== "add" ? line.old : null;
      if (no !== null && no >= range.start && no <= range.end) out.push(line.text);
    }
  }
  return out;
}

// ---- Split view ----

export interface SplitRow {
  left: PatchLine | null;
  right: PatchLine | null;
}

// Context lines sit on both sides; a run of deletions is paired line by line with the additions after it.
export function splitHunk(hunk: Hunk): SplitRow[] {
  const rows: SplitRow[] = [];
  let i = 0;
  const lines = hunk.lines;
  while (i < lines.length) {
    if (lines[i].kind === "ctx") {
      rows.push({ left: lines[i], right: lines[i] });
      i++;
      continue;
    }
    const dels: PatchLine[] = [];
    const adds: PatchLine[] = [];
    while (i < lines.length && lines[i].kind === "del") dels.push(lines[i++]);
    while (i < lines.length && lines[i].kind === "add") adds.push(lines[i++]);
    for (let j = 0; j < Math.max(dels.length, adds.length); j++) rows.push({ left: dels[j] ?? null, right: adds[j] ?? null });
  }
  return rows;
}

// ---- Expanding context ----

// The new-file lines hidden above hunk `index` (1-based, inclusive), or null when there are none.
// Above the first hunk the gap starts at line 1; there is no gap after the last hunk we can size
// without the file, so that is left to GitHub.
export function gapAbove(file: PatchFile, index: number): { start: number; end: number } | null {
  const hunk = file.hunks[index];
  if (!hunk) return null;
  const prev = file.hunks[index - 1];
  const start = prev ? prev.newStart + prev.newLines : 1;
  const end = hunk.newStart - 1;
  return end >= start ? { start, end } : null;
}

export function hunkHeader(hunk: Hunk): string {
  return `@@ -${hunk.oldStart},${hunk.oldLines} +${hunk.newStart},${hunk.newLines} @@${hunk.section ? ` ${hunk.section}` : ""}`;
}

// Adds fetched lines (new-file numbering, `firstLine` is the number of `lines[0]`) as context at
// the top of hunk `index`. Lines outside the gap are ignored. When the gap closes, the hunk joins the one above.
export function expandAbove(file: PatchFile, index: number, firstLine: number, lines: string[]): PatchFile {
  const gap = gapAbove(file, index);
  if (!gap) return file;
  const hunk = file.hunks[index];
  const delta = hunk.newStart - hunk.oldStart;
  const from = Math.max(gap.start, firstLine);
  const to = Math.min(gap.end, firstLine + lines.length - 1);
  // Only a run that ends right above the hunk can be joined to it.
  if (to < from || to !== gap.end) return file;
  const contiguous: PatchLine[] = [];
  for (let no = from; no <= to; no++) contiguous.push({ kind: "ctx", old: no - delta, new: no, text: lines[no - firstLine] });
  const grown: Hunk = {
    ...hunk,
    oldStart: hunk.oldStart - contiguous.length,
    newStart: hunk.newStart - contiguous.length,
    oldLines: hunk.oldLines + contiguous.length,
    newLines: hunk.newLines + contiguous.length,
    lines: [...contiguous, ...hunk.lines],
  };
  const hunks = [...file.hunks];
  hunks[index] = grown;
  const prev = hunks[index - 1];
  if (prev && prev.newStart + prev.newLines === grown.newStart) {
    hunks.splice(index - 1, 2, {
      ...prev,
      oldLines: prev.oldLines + grown.oldLines,
      newLines: prev.newLines + grown.newLines,
      lines: [...prev.lines, ...grown.lines],
    });
  }
  return { ...file, hunks };
}

// ---- Suggestions ----

export type BodyPart = { kind: "text"; text: string } | { kind: "suggestion"; lines: string[] };

const SUGGESTION = /```suggestion[^\n]*\n([\s\S]*?)```/g;

export function splitSuggestions(body: string): BodyPart[] {
  const parts: BodyPart[] = [];
  let last = 0;
  for (const match of body.matchAll(SUGGESTION)) {
    const before = body.slice(last, match.index);
    if (before.trim()) parts.push({ kind: "text", text: before.trim() });
    const inner = match[1].endsWith("\n") ? match[1].slice(0, -1) : match[1];
    parts.push({ kind: "suggestion", lines: inner === "" ? [] : inner.split("\n") });
    last = match.index! + match[0].length;
  }
  const rest = body.slice(last);
  if (rest.trim()) parts.push({ kind: "text", text: rest.trim() });
  return parts;
}

export function suggestionTemplate(lines: string[]): string {
  return `\`\`\`suggestion\n${lines.join("\n")}${lines.length ? "\n" : ""}\`\`\``;
}

// Inserts a suggestion block at the end of a draft, on its own lines.
export function withSuggestion(body: string, lines: string[]): string {
  const block = suggestionTemplate(lines);
  return body.trim() ? `${body.replace(/\s+$/, "")}\n\n${block}` : block;
}
