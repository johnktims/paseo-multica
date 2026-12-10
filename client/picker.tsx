import type { PluginTheme } from "@getpaseo/plugin";
import { Icon } from "@getpaseo/plugin/client/ui";
import { useEffect, useState, type ReactNode } from "react";
import { Pressable, Text, View } from "react-native";
import { TextInput } from "./keyboard";
import type { ProjectSummary, Tree } from "../shared/contracts";
import { searchTree } from "./fuzzy";
import { StarIcon } from "./star";
import { font, heights, iconSize, radii, space, weight } from "./tokens";

export type Selection = { kind: "all" } | { kind: "folder"; id: string } | { kind: "project"; id: string };

type Folder = Tree["folders"][number];

const INDENT_PER_LEVEL = 16;

export function selectionKey(selection: Selection): string {
  return selection.kind === "all" ? "all" : `${selection.kind}:${selection.id}`;
}

function descendantFolderIds(tree: Tree, folderId: string): string[] {
  const children = tree.folders.filter((folder) => folder.parentId === folderId);
  return [folderId, ...children.flatMap((child) => descendantFolderIds(tree, child.id))];
}

export function parseSelection(key: string | undefined): Selection {
  const [kind, id] = (key ?? "all").split(/:(.+)/);
  if ((kind === "folder" || kind === "project") && id) return { kind, id };
  return { kind: "all" };
}

export function projectIdsFor(tree: Tree, selection: Selection): string[] | null {
  if (selection.kind === "all") return null;
  if (selection.kind === "project") return [selection.id];
  const folderIds = new Set(descendantFolderIds(tree, selection.id));
  return tree.folders.filter((folder) => folderIds.has(folder.id)).flatMap((folder) => folder.projects.map((p) => p.id));
}

export function selectionLabel(tree: Tree | undefined, selection: Selection): string {
  if (selection.kind === "all") return "All projects";
  if (selection.kind === "folder") return tree?.folders.find((folder) => folder.id === selection.id)?.name ?? "Folder";
  const projects = [...(tree?.folders.flatMap((folder) => folder.projects) ?? []), ...(tree?.unfiled ?? [])];
  return projects.find((project) => project.id === selection.id)?.title ?? "Project";
}

function folderOfProject(tree: Tree, projectId: string): Folder | undefined {
  return tree.folders.find((folder) => folder.projects.some((project) => project.id === projectId));
}

function ancestorIds(tree: Tree, folder: Folder | undefined): string[] {
  if (!folder) return [];
  const parent = tree.folders.find((candidate) => candidate.id === folder.parentId);
  return [folder.id, ...ancestorIds(tree, parent)];
}

interface PickerProps {
  theme: PluginTheme;
  tree: Tree | undefined;
  selection: Selection;
  onSelect(selection: Selection): void;
  pinnedIds: Set<string>;
  onTogglePin(projectId: string): void;
  // Controls beside the button; the open list still spans the full width below them.
  accessory?: ReactNode;
  // Shown at the top of the open list (the phone puts favorite projects there).
  favorites?: ReactNode;
  // Each new value opens the list (the Projects shortcut).
  openRequest?: number;
}

export function Picker({ theme, tree, selection, onSelect, pinnedIds, onTogglePin, accessory, favorites, openRequest }: PickerProps) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [expanded, setExpanded] = useState<Set<string>>(new Set());
  const { colors } = theme;
  useEffect(() => {
    if (openRequest && !open) openPicker();
  }, [openRequest]);

  function openPicker() {
    if (tree) {
      const current =
        selection.kind === "project"
          ? folderOfProject(tree, selection.id)
          : tree.folders.find((folder) => selection.kind === "folder" && folder.id === selection.id);
      setExpanded(new Set([...expanded, ...ancestorIds(tree, current)]));
    }
    setOpen(!open);
  }

  function choose(next: Selection) {
    onSelect(next);
    setOpen(false);
    setQuery("");
  }

  function Star({ projectId, label }: { projectId: string; label: string }) {
    const pinned = pinnedIds.has(projectId);
    return (
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={`${pinned ? "Unfavorite" : "Favorite"} ${label}`}
        onPress={() => onTogglePin(projectId)}
        style={{ paddingHorizontal: space[2], paddingVertical: space[2] }}
      >
        <StarIcon filled={pinned} size={16} color={pinned ? colors.statusWarning : colors.foregroundMuted} />
      </Pressable>
    );
  }

  function toggle(folderId: string) {
    const next = new Set(expanded);
    if (next.has(folderId)) next.delete(folderId);
    else next.add(folderId);
    setExpanded(next);
  }

  function Row({ label, depth, active, onPress, count }: { label: string; depth: number; active: boolean; onPress(): void; count?: number }) {
    return (
      <Pressable
        accessibilityRole="button"
        accessibilityState={{ selected: active }}
        onPress={onPress}
        style={{ flex: 1, flexDirection: "row", paddingVertical: space[2], paddingLeft: 8 + depth * INDENT_PER_LEVEL, paddingRight: space[2] }}
      >
        <Text numberOfLines={1} style={{ ...font.body, flex: 1, color: active ? colors.accent : colors.foreground }}>
          {label}
        </Text>
        {count !== undefined && <Text style={{ ...font.body, color: colors.foregroundMuted }}>{count}</Text>}
      </Pressable>
    );
  }

  function ProjectRow({ project, depth }: { project: ProjectSummary; depth: number }) {
    return (
      <View style={{ flexDirection: "row", alignItems: "center" }}>
        <Row
          label={project.title}
          depth={depth}
          count={project.issueCount}
          active={selection.kind === "project" && selection.id === project.id}
          onPress={() => choose({ kind: "project", id: project.id })}
        />
        <Star projectId={project.id} label={project.title} />
      </View>
    );
  }

  function SearchResults() {
    const results = tree ? searchTree(tree, query) : [];
    if (results.length === 0) return <Text style={{ ...font.body, color: colors.foregroundMuted, padding: space[2] }}>No matches</Text>;
    return (
      <>
        {results.map((result) => (
          <View key={`${result.kind}:${result.id}`} style={{ flexDirection: "row", alignItems: "center" }}>
            <Pressable
              accessibilityRole="button"
              onPress={() => choose({ kind: result.kind, id: result.id })}
              style={{ flex: 1, paddingVertical: space[1.5], paddingHorizontal: space[2] }}
            >
              <View style={{ flexDirection: "row", alignItems: "center", gap: space[1.5] }}>
                <Icon name={result.kind === "folder" ? "Folder" : "FileText"} size={iconSize.sm} color={colors.foregroundMuted} />
                <Text numberOfLines={1} style={{ ...font.body, flex: 1, color: colors.foreground }}>
                  {result.label}
                </Text>
              </View>
              {result.path && <Text style={{ color: colors.foregroundMuted, ...font.caption, marginLeft: space[5] }}>{result.path}</Text>}
            </Pressable>
            {result.kind === "project" && <Star projectId={result.id} label={result.label} />}
          </View>
        ))}
      </>
    );
  }

  function FolderRows({ parentId, depth }: { parentId: string | null; depth: number }) {
    return (
      <>
        {tree?.folders
          .filter((folder) => folder.parentId === parentId)
          .map((folder) => {
            const isOpen = expanded.has(folder.id);
            return (
              <View key={folder.id}>
                <View style={{ flexDirection: "row", alignItems: "center" }}>
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel={`${isOpen ? "Collapse" : "Expand"} ${folder.name}`}
                    onPress={() => toggle(folder.id)}
                    style={{ paddingVertical: space[2], paddingLeft: 8 + depth * INDENT_PER_LEVEL }}
                  >
                    <Icon name={isOpen ? "ChevronDown" : "ChevronRight"} size={iconSize.md} color={colors.foregroundMuted} />
                  </Pressable>
                  <Row
                    label={folder.name}
                    depth={0}
                    active={selection.kind === "folder" && selection.id === folder.id}
                    onPress={() => choose({ kind: "folder", id: folder.id })}
                  />
                </View>
                {isOpen && (
                  <>
                    <FolderRows parentId={folder.id} depth={depth + 1} />
                    {folder.projects.map((project) => (
                      <ProjectRow key={project.id} project={project} depth={depth + 2} />
                    ))}
                  </>
                )}
              </View>
            );
          })}
      </>
    );
  }

  const unfiledOpen = expanded.has("unfiled");

  return (
    <View>
      <View style={{ flexDirection: "row", alignItems: "center", gap: space[1] }}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel="Choose project or folder"
        onPress={openPicker}
        style={{
          flex: 1,
          minWidth: 0,
          flexDirection: "row",
          alignItems: "center",
          gap: space[2],
          paddingHorizontal: space[2.5],
          height: heights.row,
          borderWidth: 1,
          borderColor: colors.border,
          borderRadius: radii.lg,
          backgroundColor: colors.surface1,
        }}
      >
        <Text numberOfLines={1} style={{ ...font.body, flex: 1, color: colors.foreground, fontWeight: weight.semibold }}>
          {selectionLabel(tree, selection)}
        </Text>
        <Icon name={open ? "ChevronUp" : "ChevronDown"} size={iconSize.md} color={colors.foregroundMuted} />
      </Pressable>
      {accessory}
      </View>
      {open && tree && (
        <View
          style={{
            marginTop: space[1],
            borderWidth: 1,
            borderColor: colors.border,
            borderRadius: radii.lg,
            backgroundColor: colors.surface1,
            paddingVertical: space[1],
          }}
        >
          <TextInput
            accessibilityLabel="Search folders and projects"
            placeholder="Search folders and projects"
            placeholderTextColor={colors.foregroundMuted}
            value={query}
            onChangeText={setQuery}
            autoCorrect={false}
            autoCapitalize="none"
            style={{ ...font.body,
              marginHorizontal: space[2],
              marginVertical: space[1],
              padding: space[2],
              borderRadius: radii.md,
              borderWidth: 1,
              borderColor: colors.border,
              color: colors.foreground,
              backgroundColor: colors.surface0,
            }}
          />
          {!query.trim() && favorites}
          {query.trim() ? (
            <SearchResults />
          ) : (
            <>
          <Row label="All projects" depth={0} active={selection.kind === "all"} onPress={() => choose({ kind: "all" })} />
          {tree.foldersError && (
            <Text style={{ ...font.body, color: colors.statusWarning, paddingHorizontal: space[2], paddingVertical: space[1] }}>
              Folders unavailable: {tree.foldersError}
            </Text>
          )}
          <FolderRows parentId={null} depth={0} />
          {tree.unfiled.length > 0 && (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={`${unfiledOpen ? "Collapse" : "Expand"} unfiled projects`}
              onPress={() => toggle("unfiled")}
              style={{ flexDirection: "row", alignItems: "center", gap: space[1], padding: space[2] }}
            >
              <Icon name={unfiledOpen ? "ChevronDown" : "ChevronRight"} size={iconSize.md} color={colors.foregroundMuted} />
              <Text style={{ ...font.body, color: colors.foregroundMuted }}>Unfiled ({tree.unfiled.length})</Text>
            </Pressable>
          )}
          {unfiledOpen && tree.unfiled.map((project) => <ProjectRow key={project.id} project={project} depth={2} />)}
            </>
          )}
        </View>
      )}
    </View>
  );
}
