import type { Tree } from "../shared/contracts.ts";

export interface SearchResult {
  kind: "folder" | "project";
  id: string;
  label: string;
  path: string | null;
}

const WORD_START_BONUS = 5;
const CONSECUTIVE_BONUS = 3;

function isWordStart(text: string, index: number): boolean {
  return index === 0 || !/[a-z0-9]/i.test(text[index - 1]);
}

export function fuzzyScore(query: string, text: string): number | null {
  const needle = query.trim().toLowerCase();
  const haystack = text.toLowerCase();
  let score = 0;
  let previous = -2;
  let from = 0;
  for (const char of needle) {
    if (char === " ") continue;
    const index = haystack.indexOf(char, from);
    if (index < 0) return null;
    score += 1 + (isWordStart(text, index) ? WORD_START_BONUS : 0) + (index === previous + 1 ? CONSECUTIVE_BONUS : 0);
    previous = index;
    from = index + 1;
  }
  return score;
}

function folderPath(tree: Tree, folderId: string | null): string | null {
  const names: string[] = [];
  let current = tree.folders.find((folder) => folder.id === folderId);
  while (current) {
    names.unshift(current.name);
    current = tree.folders.find((folder) => folder.id === current?.parentId);
  }
  return names.length ? names.join(" / ") : null;
}

export function searchTree(tree: Tree, query: string): SearchResult[] {
  if (!query.trim()) return [];
  const candidates: SearchResult[] = [
    ...tree.folders.map((folder) => ({ kind: "folder" as const, id: folder.id, label: folder.name, path: folderPath(tree, folder.parentId) })),
    ...tree.folders.flatMap((folder) =>
      folder.projects.map((project) => ({ kind: "project" as const, id: project.id, label: project.title, path: folderPath(tree, folder.id) })),
    ),
    ...tree.unfiled.map((project) => ({ kind: "project" as const, id: project.id, label: project.title, path: "Unfiled" })),
  ];
  return candidates
    .map((candidate) => ({ candidate, score: fuzzyScore(query, candidate.label) }))
    .filter((entry): entry is { candidate: SearchResult; score: number } => entry.score !== null)
    .sort((a, b) => b.score - a.score || (a.candidate.kind === "folder" ? -1 : 1) - (b.candidate.kind === "folder" ? -1 : 1) || a.candidate.label.localeCompare(b.candidate.label))
    .map((entry) => entry.candidate);
}
