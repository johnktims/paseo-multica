// Flattens a PR's files, hunks, lines and review threads into the rows one virtualised list renders.
import type { ReviewThread } from "../shared/contracts.ts";
import { gapAbove, hunkHeader, lineKey, placeThreads, splitHunk, type PatchFile, type PatchLine, type Side } from "../shared/pr-diff.ts";

export type Row =
  | { key: string; type: "file"; path: string; file: PatchFile; collapsed: boolean; viewed: boolean; threads: number }
  | { key: string; type: "detached"; path: string; threads: ReviewThread[] }
  | { key: string; type: "hunk"; path: string; hunkIndex: number; header: string; gap: { start: number; end: number } | null }
  | { key: string; type: "line"; path: string; line: PatchLine }
  | { key: string; type: "split"; path: string; left: PatchLine | null; right: PatchLine | null }
  | { key: string; type: "threads"; path: string; threads: ReviewThread[] }
  | { key: string; type: "note"; path: string; text: string };

export interface RowOptions {
  collapsed: ReadonlySet<string>;
  viewed: ReadonlySet<string>;
  split: boolean;
}

function lineKeys(line: PatchLine): string[] {
  const keys: string[] = [];
  if (line.kind !== "add" && line.old !== null) keys.push(lineKey("LEFT", line.old));
  if (line.kind !== "del" && line.new !== null) keys.push(lineKey("RIGHT", line.new));
  return keys;
}

export function buildRows(files: PatchFile[], threads: ReviewThread[], options: RowOptions): Row[] {
  const rows: Row[] = [];
  for (const file of files) {
    const { inline, detached } = placeThreads(file, threads);
    const collapsed = options.collapsed.has(file.path);
    const count = threads.filter((t) => t.path === file.path).length;
    rows.push({ key: `f:${file.path}`, type: "file", path: file.path, file, collapsed, viewed: options.viewed.has(file.path), threads: count });
    if (collapsed) continue;
    if (detached.length) rows.push({ key: `d:${file.path}`, type: "detached", path: file.path, threads: detached });
    if (file.binary) rows.push({ key: `n:${file.path}`, type: "note", path: file.path, text: "Binary file not shown." });
    else if (file.hunks.length === 0 && !file.truncated) rows.push({ key: `n:${file.path}`, type: "note", path: file.path, text: file.status === "renamed" ? `Renamed from ${file.oldPath} without changes.` : "No changes to show." });
    // A thread shows once, under the first row that carries its line (a context line has two keys).
    const shown = new Set<string>();
    const threadsFor = (keys: string[]): ReviewThread[] => {
      const out: ReviewThread[] = [];
      for (const key of keys) {
        if (shown.has(key)) continue;
        const found = inline.get(key);
        if (found) {
          shown.add(key);
          out.push(...found);
        }
      }
      return out;
    };
    file.hunks.forEach((hunk, hunkIndex) => {
      rows.push({ key: `h:${file.path}:${hunkIndex}:${hunk.newStart}`, type: "hunk", path: file.path, hunkIndex, header: hunkHeader(hunk), gap: gapAbove(file, hunkIndex) });
      if (options.split) {
        for (const pair of splitHunk(hunk)) {
          const id = `${pair.left?.old ?? "-"}/${pair.right?.new ?? "-"}`;
          rows.push({ key: `s:${file.path}:${id}`, type: "split", path: file.path, left: pair.left, right: pair.right });
          const keys = [...(pair.left ? lineKeys(pair.left) : []), ...(pair.right ? lineKeys(pair.right) : [])];
          const found = threadsFor(keys);
          if (found.length) rows.push({ key: `t:${file.path}:${id}`, type: "threads", path: file.path, threads: found });
        }
      } else {
        for (const line of hunk.lines) {
          const id = `${line.old ?? "-"}/${line.new ?? "-"}`;
          rows.push({ key: `l:${file.path}:${id}`, type: "line", path: file.path, line });
          const found = threadsFor(lineKeys(line));
          if (found.length) rows.push({ key: `t:${file.path}:${id}`, type: "threads", path: file.path, threads: found });
        }
      }
    });
    if (file.truncated) rows.push({ key: `n:${file.path}:more`, type: "note", path: file.path, text: "This file is long; the rest is on GitHub." });
  }
  return rows;
}

// Where each file's header row is, for "jump to file".
export function fileIndex(rows: Row[]): Map<string, number> {
  const index = new Map<string, number>();
  rows.forEach((row, i) => {
    if (row.type === "file") index.set(row.path, i);
  });
  return index;
}

// The longest code line, for sizing the horizontally scrolling diff.
export function longestLine(files: PatchFile[]): number {
  let longest = 0;
  for (const file of files) for (const hunk of file.hunks) for (const line of hunk.lines) longest = Math.max(longest, line.text.length);
  return longest;
}

// The viewed-files key: a new push resets what was viewed, like GitHub.
export function viewedKey(repo: string, number: number, headSha: string): string {
  return `${repo}#${number}@${headSha}`;
}

// Keeps the newest `limit` PRs' viewed lists.
export function setViewed(all: Record<string, string[]>, key: string, path: string, viewed: boolean, limit = 30): Record<string, string[]> {
  const current = new Set(all[key] ?? []);
  if (viewed) current.add(path);
  else current.delete(path);
  const { [key]: _old, ...rest } = all;
  const next = { ...rest, [key]: [...current] };
  const keys = Object.keys(next);
  for (const stale of keys.slice(0, Math.max(0, keys.length - limit))) delete next[stale];
  return next;
}

// Where in a diff a row sits, the same for its split and unified rows (layout-flip.ts rememberAnchor):
// a line by its side and number (a replacement's added line 221 and removed line 221 are different
// rows), a hunk by its index, a thread row by the line it is on, anything else by its file.
export type RowAnchor =
  | { path: string; at: "file" }
  | { path: string; at: "line"; side: Side; line: number }
  | { path: string; at: "hunk"; hunk: number }
  | { path: string; at: "threads"; side: Side; line: number };

// The number a line or split row has on `side`, if it has that side.
function lineOn(row: Row, side: Side): number | null {
  if (row.type === "line") {
    if (side === "LEFT") return row.line.kind !== "add" ? row.line.old : null;
    return row.line.kind !== "del" ? row.line.new : null;
  }
  if (row.type === "split") return side === "LEFT" ? (row.left?.old ?? null) : (row.right?.new ?? null);
  return null;
}

// `prefer`: the side to name for a split row that has both (a replacement's removed line beside the
// added one): the side the place had, so a removed line stays removed through a split diff and back.
export function anchorOf(row: Row, prefer: Side = "RIGHT"): RowAnchor {
  const { path } = row;
  if (row.type === "line") return row.line.kind === "del" ? { path, at: "line", side: "LEFT", line: row.line.old! } : { path, at: "line", side: "RIGHT", line: row.line.new! };
  if (row.type === "split") {
    const left = row.left?.old ?? null;
    const right = row.right?.new ?? null;
    if (left !== null && (prefer === "LEFT" || right === null)) return { path, at: "line", side: "LEFT", line: left };
    if (right !== null) return { path, at: "line", side: "RIGHT", line: right };
    return { path, at: "file" };
  }
  if (row.type === "hunk") return { path, at: "hunk", hunk: row.hunkIndex };
  if (row.type === "threads") {
    const thread = row.threads[0];
    const line = thread?.line ?? thread?.originalLine ?? null;
    if (thread && line !== null) return { path, at: "threads", side: thread.side, line };
  }
  return { path, at: "file" };
}

// The index of the row `anchor` names: the line itself on its side (a thread row: the threads under
// it), else the nearest line after it on that side, else the file's header; -1 when the file is gone.
export function anchorIndex(rows: readonly Row[], anchor: RowAnchor): number {
  let header = -1;
  let exact = -1;
  let after = -1;
  for (let i = 0; i < rows.length; i++) {
    const row = rows[i]!;
    if (row.path !== anchor.path) continue;
    if (header < 0) header = i;
    if (anchor.at === "file") return header;
    if (anchor.at === "hunk") {
      if (row.type === "hunk" && row.hunkIndex === anchor.hunk) return i;
      continue;
    }
    const at = lineOn(row, anchor.side);
    if (at === null) continue;
    if (at === anchor.line) {
      exact = i;
      break;
    }
    if (after < 0 && at > anchor.line) after = i;
  }
  if (exact >= 0) {
    const next = rows[exact + 1];
    return anchor.at === "threads" && next?.type === "threads" && next.path === anchor.path ? exact + 1 : exact;
  }
  return after >= 0 ? after : header;
}
