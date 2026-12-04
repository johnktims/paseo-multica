import type { ProjectSummary, Tree } from "../shared/contracts.ts";

export interface RawProject {
  id: string;
  title: string;
  issue_count: number;
  last_activity_at: string | null;
}

export interface RawFolders {
  folders: { id: string; name: string; parent_id?: string | null }[];
  filed: { project_id: string; folder_id: string }[];
}

function newestFirst(a: ProjectSummary, b: ProjectSummary): number {
  return (b.lastActivityAt ?? "").localeCompare(a.lastActivityAt ?? "");
}

function summarize(project: RawProject): ProjectSummary {
  return {
    id: project.id,
    title: project.title,
    issueCount: project.issue_count,
    lastActivityAt: project.last_activity_at,
  };
}

export function buildTree(projects: RawProject[], raw: RawFolders | null, error: string | null): Tree {
  const summaries = projects.map(summarize).sort(newestFirst);
  const folderIdByProject = new Map((raw?.filed ?? []).map((entry) => [entry.project_id, entry.folder_id]));
  const folders = (raw?.folders ?? []).map((folder) => ({
    id: folder.id,
    name: folder.name,
    parentId: folder.parent_id ?? null,
    projects: summaries.filter((project) => folderIdByProject.get(project.id) === folder.id),
  }));
  const folderIds = new Set(folders.map((folder) => folder.id));
  const unfiled = summaries.filter((project) => !folderIds.has(folderIdByProject.get(project.id) ?? ""));
  return { folders, unfiled, foldersError: error };
}
