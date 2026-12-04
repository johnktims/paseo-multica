export interface DiffLine {
  kind: "add" | "del" | "ctx";
  no: number | null;
  text: string;
}

export interface DiffFile {
  path: string;
  lines: DiffLine[];
}

export function parseDiff(text: string): DiffFile[] {
  const files: DiffFile[] = [];
  let file: DiffFile | null = null;
  let oldNo = 0;
  let newNo = 0;
  for (const line of text.split("\n")) {
    if (line.startsWith("diff --git ")) {
      const match = / b\/(.+)$/.exec(line);
      file = { path: match ? match[1] : line, lines: [] };
      files.push(file);
      continue;
    }
    if (!file) continue;
    if (line.startsWith("+++ ")) {
      if (line !== "+++ /dev/null") file.path = line.replace(/^\+\+\+ b\//, "");
      continue;
    }
    if (line.startsWith("--- ") || line.startsWith("index ") || line.startsWith("new file") || line.startsWith("deleted file") || line.startsWith("similarity") || line.startsWith("rename ") || line.startsWith("Binary")) continue;
    const hunk = /^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@/.exec(line);
    if (hunk) {
      oldNo = Number(hunk[1]);
      newNo = Number(hunk[2]);
      file.lines.push({ kind: "ctx", no: null, text: line });
      continue;
    }
    if (line.startsWith("+")) file.lines.push({ kind: "add", no: newNo++, text: line });
    else if (line.startsWith("-")) {
      file.lines.push({ kind: "del", no: null, text: line });
      oldNo++;
    } else if (line.startsWith(" ")) {
      file.lines.push({ kind: "ctx", no: newNo++, text: line });
      oldNo++;
    }
  }
  return files.map((f) => ({ ...f, lines: hideWhitespaceChanges(f.lines) })).filter((f) => f.lines.some((l) => l.kind !== "ctx"));
}

const squash = (line: DiffLine) => line.text.slice(1).replace(/\s+/g, "");

function hideWhitespaceChanges(lines: DiffLine[]): DiffLine[] {
  const out: DiffLine[] = [];
  let i = 0;
  while (i < lines.length) {
    if (lines[i].kind === "ctx") {
      out.push(lines[i++]);
      continue;
    }
    const dels: DiffLine[] = [];
    const adds: DiffLine[] = [];
    while (i < lines.length && lines[i].kind === "del") dels.push(lines[i++]);
    while (i < lines.length && lines[i].kind === "add") adds.push(lines[i++]);
    const pairedAdds = new Set<number>();
    const keptDels: DiffLine[] = [];
    let from = 0;
    for (const del of dels) {
      const match = adds.findIndex((add, j) => j >= from && !pairedAdds.has(j) && squash(add) === squash(del));
      if (match < 0) keptDels.push(del);
      else {
        pairedAdds.add(match);
        from = match + 1;
      }
    }
    out.push(...keptDels, ...adds.map((add, j) => (pairedAdds.has(j) ? { kind: "ctx" as const, no: add.no, text: ` ${add.text.slice(1)}` } : add)));
  }
  return out;
}

const FILE_LINES = 300;
const TOTAL_LINES = 4000;
const NOISY = /(^|\/)(pnpm-lock\.yaml|package-lock\.json|yarn\.lock|go\.sum|Cargo\.lock|poetry\.lock|uv\.lock|\.terraform\.lock\.hcl)$/;

export function diffView(text: string): { files: { path: string; additions: number; deletions: number; lines: DiffLine[]; truncated: boolean }[]; truncated: boolean } {
  let budget = TOTAL_LINES;
  let truncated = false;
  const files = parseDiff(text).map((file) => {
    const additions = file.lines.filter((l) => l.kind === "add").length;
    const deletions = file.lines.filter((l) => l.kind === "del").length;
    const limit = Math.min(NOISY.test(file.path) ? 40 : FILE_LINES, Math.max(budget, 0));
    const lines = file.lines.slice(0, limit);
    budget -= lines.length;
    const cut = lines.length < file.lines.length;
    truncated ||= cut;
    return { path: file.path, additions, deletions, lines, truncated: cut };
  });
  return { files, truncated };
}
