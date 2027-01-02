import type { PluginTheme } from "@getpaseo/plugin";
import { Icon } from "@getpaseo/plugin/client/ui";
import { useEffect, useState, type ReactNode } from "react";
import { Pressable, ScrollView, Text, View } from "react-native";
import { TextInput } from "./keyboard";
import type { ProjectSummary, Tree } from "../shared/contracts";
import { searchTree } from "./fuzzy";
import { StarIcon } from "./star";
import { font, heights, iconSize, radii, space, weight } from "./tokens";
import { paletteOf } from "./palette";
import { TapFace } from "./tap-target";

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
  // Wide board header (issue #111): the button is as wide as its label (up to FIT_MAX_WIDTH) and 28
  // high, and the open list floats over the board under it instead of pushing the board down.
  fit?: boolean;
}

const FIT_MAX_WIDTH = 260;
const FIT_MIN_WIDTH = 88;
const FIT_LIST_WIDTH = 320;
const FIT_LIST_MAX_HEIGHT = 480;

export function Picker({ theme, tree, selection, onSelect, pinnedIds, onTogglePin, accessory, favorites, openRequest, fit = false }: PickerProps) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [expanded, setExpanded] = useState<Set<string>>(new Set());
  const colors = paletteOf(theme);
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
        <StarIcon filled={pinned} size={16} color={pinned ? colors.star : colors.textMuted} />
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
        <Text numberOfLines={1} style={{ ...font.body, flex: 1, color: active ? colors.brand : colors.text }}>
          {label}
        </Text>
        {count !== undefined && <Text style={{ ...font.body, color: colors.textMuted }}>{count}</Text>}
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
    if (results.length === 0) return <Text style={{ ...font.body, color: colors.textMuted, padding: space[2] }}>No matches</Text>;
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
                <Icon name={result.kind === "folder" ? "Folder" : "FileText"} size={iconSize.sm} color={colors.textMuted} />
                <Text numberOfLines={1} style={{ ...font.body, flex: 1, color: colors.text }}>
                  {result.label}
                </Text>
              </View>
              {result.path && <Text style={{ color: colors.textMuted, ...font.caption, marginLeft: space[5] }}>{result.path}</Text>}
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
                    <Icon name={isOpen ? "ChevronDown" : "ChevronRight"} size={iconSize.md} color={colors.textMuted} />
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
    <View style={fit ? { maxWidth: FIT_MAX_WIDTH, flexShrink: 1, minWidth: FIT_MIN_WIDTH, zIndex: 40 } : undefined}>
      <View style={{ flexDirection: "row", alignItems: "center", gap: space[1] }}>
      <TapFace
        compact={!fit}
        accessibilityRole="button"
        accessibilityLabel="Choose project or folder"
        accessibilityState={{ expanded: open }}
        onPress={openPicker}
        style={{ flex: 1, minWidth: 0 }}
        face={() => ({
          ...(fit ? { flexShrink: 1, minWidth: 0 } : null),
          flexDirection: "row",
          alignItems: "center",
          gap: fit ? space[1] : space[2],
          paddingHorizontal: fit ? space[2] : space[2.5],
          height: fit ? heights.button : heights.row,
          borderWidth: 1,
          borderColor: open && fit ? colors.selectedBorder : colors.border,
          borderRadius: fit ? radii.md : radii.lg,
          backgroundColor: colors.surface,
        })}
      >
        <Text numberOfLines={1} style={{ ...(fit ? font.label : font.body), flex: fit ? undefined : 1, flexShrink: 1, color: colors.text, fontWeight: weight.semibold }}>
          {selectionLabel(tree, selection)}
        </Text>
        <Icon name={open ? "ChevronUp" : "ChevronDown"} size={fit ? iconSize.sm : iconSize.md} color={colors.textMuted} />
      </TapFace>
      {accessory}
      </View>
      {open && tree && (
        <View
          style={{
            borderWidth: 1,
            borderColor: colors.border,
            borderRadius: radii.lg,
            backgroundColor: fit ? colors.popover : colors.surface,
            paddingVertical: space[1],
            ...(fit
              ? {
                  position: "absolute" as const,
                  top: heights.button + space[1],
                  left: 0,
                  width: FIT_LIST_WIDTH,
                  maxHeight: FIT_LIST_MAX_HEIGHT,
                  ...colors.popoverShadow,
                }
              : null),
          }}
        >
          <ListFrame fit={fit}>
          <TextInput
            accessibilityLabel="Search folders and projects"
            placeholder="Search folders and projects"
            placeholderTextColor={colors.textMuted}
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
              color: colors.text,
              backgroundColor: colors.page,
            }}
          />
          {!query.trim() && favorites}
          {query.trim() ? (
            <SearchResults />
          ) : (
            <>
          <Row label="All projects" depth={0} active={selection.kind === "all"} onPress={() => choose({ kind: "all" })} />
          {tree.foldersError && (
            <Text style={{ ...font.body, color: colors.warningText, paddingHorizontal: space[2], paddingVertical: space[1] }}>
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
              <Icon name={unfiledOpen ? "ChevronDown" : "ChevronRight"} size={iconSize.md} color={colors.textMuted} />
              <Text style={{ ...font.body, color: colors.textMuted }}>Unfiled ({tree.unfiled.length})</Text>
            </Pressable>
          )}
          {unfiledOpen && tree.unfiled.map((project) => <ProjectRow key={project.id} project={project} depth={2} />)}
            </>
          )}
          </ListFrame>
        </View>
      )}
    </View>
  );
}

// The floating list scrolls inside its maximum height; the in-flow one (a phone) grows with the page.
function ListFrame({ fit, children }: { fit: boolean; children: ReactNode }) {
  if (!fit) return <>{children}</>;
  return (
    <ScrollView style={{ flexGrow: 0 }} keyboardShouldPersistTaps="handled">
      {children}
    </ScrollView>
  );
}
