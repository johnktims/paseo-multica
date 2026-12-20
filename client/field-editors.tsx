import { useIsLocal } from "./local";
import type { PluginTheme } from "@getpaseo/plugin";
import { useRpc, useKey } from "./source";
import { Icon, useToast } from "@getpaseo/plugin/client/ui";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useRef, useState, type ReactNode } from "react";
import { Pressable, Text, View } from "react-native";
import { TextInput } from "./keyboard";
import { labelsRpc, PRIORITIES, searchRpc, treeRpc, updateIssueRpc, type IssueChange, type issueRpc } from "../shared/contracts";
import { fuzzyScore } from "./fuzzy";
import { buttonBox, buttonLabel, font, heights, iconSize, radii, space } from "./tokens";
import { useCompactKeys } from "./shortcut-runtime";
import { useChoiceFocus } from "./choice-focus";
import { paletteOf } from "./palette";
import { useStoredState } from "./use-stored";
import { sourceKey, useSource } from "./source";

type Issue = (typeof issueRpc)["output"]["_output"];

export type EditableField = "priority" | "labels" | "project" | "parent" | "blockedBy" | "startDate" | "dueDate";

export const PRIORITY_LABELS: Record<string, string> = { none: "No priority", urgent: "Urgent", high: "High", medium: "Medium", low: "Low" };

const MAX_SUGGESTIONS = 8;
const SEARCH_DELAY_MS = 300;
const DAY_MS = 24 * 60 * 60 * 1000;

interface EditorProps {
  theme: PluginTheme;
  issue: Issue;
  onDone(): void;
}

// Where a ticket's field pickers keep what is open and the search typed in it (issue #187): a phone
// turned to landscape draws the other layout and every component mounts afresh, so a half-typed
// search would otherwise be lost. Kept only for the mount that follows a flip (`afterFlip`); the
// owner clears it when the picker closes (clearDrafts).
export function useTicketPickerKey(issueId: string): string {
  return `ticket-picker:${sourceKey(useSource())}:${issueId}`;
}

// A picker's typed search: in the session store under `key` when there is one, else the component's.
function usePickerQuery(key: string | undefined): [string, (next: string) => void] {
  const local = useState("");
  const stored = useStoredState(key ?? "ticket-picker:unkeyed", "", { afterFlip: true });
  return key ? stored : local;
}

function useIssueChange(issueId: string, onSuccess?: () => void) {
  const qk = useKey();
  const update = useRpc(updateIssueRpc);
  const queryClient = useQueryClient();
  const toast = useToast();
  return useMutation({
    mutationFn: (change: IssueChange) => update({ issueId, change }),
    onSuccess: () => {
      onSuccess?.();
      void queryClient.invalidateQueries({ queryKey: qk() });
    },
    onError: (failure: Error) => toast.error(`Couldn't save the change: ${failure.message}`),
  });
}

function rankByName<T>(items: T[], query: string, name: (item: T) => string): T[] {
  if (!query.trim()) return items;
  return items
    .map((item) => ({ item, score: fuzzyScore(query, name(item)) }))
    .filter((entry): entry is { item: T; score: number } => entry.score !== null)
    .sort((a, b) => b.score - a.score)
    .map((entry) => entry.item);
}

export function Option({
  theme,
  label,
  selected,
  color,
  disabled,
  onPress,
  accessibilityLabel,
  focus,
  focused = false,
  compact,
}: {
  theme: PluginTheme;
  label: string;
  selected: boolean;
  color?: string;
  disabled?: boolean;
  onPress(): void;
  // When the label alone is ambiguous (a model under its provider's heading).
  accessibilityLabel?: string;
  // Keyboard focus from useChoiceFocus (issue #153): its ref and focus handlers, and whether it has it.
  focus?: { ref(node: unknown): void; onFocus(): void; onBlur(): void };
  focused?: boolean;
  compact?: boolean;
}) {
  const colors = paletteOf(theme);
  return (
    <Pressable
      {...focus}
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel ?? label}
      accessibilityState={{ selected, disabled }}
      disabled={disabled}
      onPress={onPress}
      style={{
        flexDirection: "row",
        alignItems: "center",
        minHeight: compact ? heights.tap : undefined,
        gap: space[1.5],
        paddingHorizontal: space[2.5],
        paddingVertical: space[1.5],
        borderRadius: radii.full,
        borderWidth: 1,
        borderColor: selected || focused ? colors.selectedBorder : colors.border,
        backgroundColor: selected ? colors.selected : focused ? colors.hover : colors.surface,
        opacity: disabled ? 0.5 : 1,
      }}
    >
      {color && <View style={{ width: 8, height: 8, borderRadius: radii.sm, backgroundColor: color }} />}
      <Text style={{ ...font.body, color: colors.text }}>{label}</Text>
      {selected && <Icon name="Check" size={iconSize.sm} color={colors.checkMark} />}
    </Pressable>
  );
}

function FilterInput({ theme, value, onChange, placeholder }: { theme: PluginTheme; value: string; onChange(text: string): void; placeholder: string }) {
  const colors = paletteOf(theme);
  return (
    <TextInput
      accessibilityLabel={placeholder}
      placeholder={placeholder}
      placeholderTextColor={colors.textMuted}
      value={value}
      onChangeText={onChange}
      autoFocus
      autoCapitalize="none"
      autoCorrect={false}
      style={{ ...font.body,
        color: colors.text,
        borderWidth: 1,
        borderColor: colors.inputBorder,
        borderRadius: radii.md,
        paddingHorizontal: space[2.5],
        paddingVertical: space[2],
        backgroundColor: colors.surface,
      }}
    />
  );
}

export function Options({ children }: { children: ReactNode }) {
  return <View style={{ flexDirection: "row", flexWrap: "wrap", alignItems: "flex-start", gap: space[1.5] }}>{children}</View>;
}

// With a keyboard the chips take focus on the current priority: arrows move, Enter picks, Esc
// closes (`onClose`, choice-focus.tsx).
export function PriorityEditor({ theme, issue, onDone, onClose }: EditorProps & { onClose?(): void }) {
  const change = useIssueChange(issue.id, onDone);
  const focus = useChoiceFocus({ count: PRIORITIES.length, current: PRIORITIES.indexOf(issue.priority as (typeof PRIORITIES)[number]), enabled: !useCompactKeys(), onClose: onClose ?? onDone });
  return (
    <View accessibilityRole="menu" accessibilityLabel="Priorities" {...focus.container}>
      <Options>
        {PRIORITIES.map((priority, index) => (
          <Option
            key={priority}
            theme={theme}
            label={PRIORITY_LABELS[priority]}
            selected={issue.priority === priority}
            disabled={change.isPending}
            focus={focus.item(index)}
            focused={focus.focused === index}
            // The current priority is a choice too, so focus can start on it; picking it just closes.
            onPress={() => (issue.priority === priority ? onDone() : change.mutate({ kind: "priority", value: priority }))}
          />
        ))}
      </Options>
    </View>
  );
}

export function LabelsEditor({ theme, issue }: EditorProps) {
  const qk = useKey();
  const listLabels = useRpc(labelsRpc);
  const labels = useQuery({ queryKey: qk("labels"), queryFn: () => listLabels({}), staleTime: 5 * 60_000 });
  const change = useIssueChange(issue.id);
  const [query, setQuery] = usePickerQuery(`${useTicketPickerKey(issue.id)}:query:labels`);
  const applied = new Set(issue.details.labels.map((label) => label.id));
  const matches = rankByName(labels.data ?? [], query, (label) => label.name).slice(0, MAX_SUGGESTIONS * 2);
  return (
    <View style={{ gap: space[2] }}>
      <FilterInput theme={theme} value={query} onChange={setQuery} placeholder="Filter labels" />
      <Options>
        {matches.map((label) => {
          const on = applied.has(label.id);
          return (
            <Option
              key={label.id}
              theme={theme}
              label={label.name}
              color={label.color}
              selected={on}
              disabled={change.isPending}
              onPress={() => change.mutate({ kind: on ? "removeLabel" : "addLabel", labelId: label.id })}
            />
          );
        })}
      </Options>
      {labels.data && matches.length === 0 && <Text style={{ ...font.body, color: paletteOf(theme).textMuted }}>No labels match.</Text>}
    </View>
  );
}

export function useProjectsState() {
  const qk = useKey();
  const getTree = useRpc(treeRpc);
  const tree = useQuery({ queryKey: qk("tree"), queryFn: () => getTree({}), staleTime: 60_000 });
  const projects = tree.data ? [...tree.data.folders.flatMap((folder) => folder.projects), ...tree.data.unfiled] : [];
  return { projects, loaded: tree.isSuccess || tree.isError };
}

export function useProjects() {
  return useProjectsState().projects;
}

export function ProjectOptions({
  theme,
  selectedId,
  disabled,
  onPick,
  storeKey,
}: {
  theme: PluginTheme;
  selectedId: string | null;
  disabled?: boolean;
  onPick(projectId: string | null): void;
  // Keeps the typed search across a layout flip (usePickerQuery).
  storeKey?: string;
}) {
  const projects = useProjects();
  const [query, setQuery] = usePickerQuery(storeKey);
  const matches = rankByName(projects, query, (project) => project.title).slice(0, MAX_SUGGESTIONS);
  const local = useIsLocal();
  if (projects.length === 0) {
    return (
      <Text style={{ color: paletteOf(theme).textMuted, ...font.caption }}>
        {local ? "No projects on this host yet. Add one with Add project in Paseo's sidebar; it shows up here." : "No projects yet."}
      </Text>
    );
  }
  return (
    <View style={{ gap: space[2] }}>
      <FilterInput theme={theme} value={query} onChange={setQuery} placeholder="Find a project" />
      <Options>
        {matches.map((project) => (
          <Option
            key={project.id}
            theme={theme}
            label={project.title}
            selected={selectedId === project.id}
            disabled={disabled}
            onPress={() => onPick(project.id)}
          />
        ))}
        {selectedId && !query && <Option theme={theme} label="No project" selected={false} disabled={disabled} onPress={() => onPick(null)} />}
      </Options>
    </View>
  );
}

export function ProjectEditor({ theme, issue, onDone }: EditorProps) {
  const change = useIssueChange(issue.id, onDone);
  return (
    <ProjectOptions
      theme={theme}
      selectedId={issue.projectId}
      disabled={change.isPending}
      onPick={(projectId) => change.mutate({ kind: "project", projectId })}
      storeKey={`${useTicketPickerKey(issue.id)}:query:project`}
    />
  );
}

function useIssueSearch(excludeIds: string[], storeKey: string) {
  const qk = useKey();
  const search = useRpc(searchRpc);
  const [text, setText] = usePickerQuery(storeKey);
  // A search kept across a flip runs again at once.
  const [term, setTerm] = useState(() => text.trim());
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const results = useQuery({
    queryKey: qk("search", term),
    queryFn: () => search({ query: term }),
    enabled: term.length > 0,
    staleTime: 30_000,
  });
  function change(next: string) {
    setText(next);
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(() => setTerm(next.trim()), SEARCH_DELAY_MS);
  }
  const matches = (results.data ?? []).filter((result) => !excludeIds.includes(result.id)).slice(0, MAX_SUGGESTIONS);
  return { text, change, matches, searching: results.isFetching };
}

function IssueResults({
  theme,
  matches,
  disabled,
  onPick,
}: {
  theme: PluginTheme;
  matches: { id: string; identifier: string; title: string }[];
  disabled: boolean;
  onPick(id: string): void;
}) {
  const colors = paletteOf(theme);
  return (
    <View style={{ gap: space[1] }}>
      {matches.map((match) => (
        <Pressable
          key={match.id}
          accessibilityRole="button"
          accessibilityLabel={`${match.identifier} ${match.title}`}
          disabled={disabled}
          onPress={() => onPick(match.id)}
          style={({ pressed }) => ({ flexDirection: "row", gap: space[2], paddingVertical: space[1.5], paddingHorizontal: space[2], borderRadius: radii.md, backgroundColor: pressed ? colors.pressed : "transparent" })}
        >
          <Text style={{ ...font.body, color: colors.textMuted }}>{match.identifier}</Text>
          <Text numberOfLines={1} style={{ ...font.body, flex: 1, color: colors.text }}>
            {match.title}
          </Text>
        </Pressable>
      ))}
    </View>
  );
}

export function ParentEditor({ theme, issue, onDone }: EditorProps) {
  const change = useIssueChange(issue.id, onDone);
  const search = useIssueSearch([issue.id, issue.details.parent?.id ?? ""], `${useTicketPickerKey(issue.id)}:query:parent`);
  return (
    <View style={{ gap: space[2] }}>
      <FilterInput theme={theme} value={search.text} onChange={search.change} placeholder="Search tickets by title or ID" />
      <IssueResults theme={theme} matches={search.matches} disabled={change.isPending} onPick={(parentId) => change.mutate({ kind: "parent", parentId })} />
      {issue.details.parent && !search.text && (
        <Options>
          <Option theme={theme} label="Remove parent" selected={false} disabled={change.isPending} onPress={() => change.mutate({ kind: "parent", parentId: null })} />
        </Options>
      )}
    </View>
  );
}

export function BlockedByEditor({ theme, issue }: EditorProps) {
  const colors = paletteOf(theme);
  const change = useIssueChange(issue.id);
  const search = useIssueSearch([issue.id, ...issue.details.blockedBy.map((blocker) => blocker.id)], `${useTicketPickerKey(issue.id)}:query:blockedBy`);
  return (
    <View style={{ gap: space[2] }}>
      {issue.details.blockedBy.length > 0 && (
        <Options>
          {issue.details.blockedBy.map((blocker) =>
            blocker.manual ? (
              <Pressable
                key={blocker.id}
                accessibilityRole="button"
                accessibilityLabel={`Remove blocker ${blocker.identifier}`}
                disabled={change.isPending}
                onPress={() => change.mutate({ kind: "removeBlocker", issueId: blocker.id })}
                style={{ flexDirection: "row", alignItems: "center", gap: space[1], paddingHorizontal: space[2.5], paddingVertical: space[1.5], borderRadius: radii.full, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.surface }}
              >
                <Text style={{ ...font.body, color: colors.text }}>{blocker.identifier}</Text>
                <Icon name="X" size={iconSize.sm} color={colors.textMuted} />
              </Pressable>
            ) : (
              <View key={blocker.id} style={{ paddingHorizontal: space[2.5], paddingVertical: space[1.5], borderRadius: radii.full, borderWidth: 1, borderColor: colors.border }}>
                <Text style={{ ...font.body, color: colors.textMuted }}>{blocker.identifier} · from stage</Text>
              </View>
            ),
          )}
        </Options>
      )}
      <FilterInput theme={theme} value={search.text} onChange={search.change} placeholder="Add a blocker: search tickets" />
      <IssueResults theme={theme} matches={search.matches} disabled={change.isPending} onPick={(issueId) => change.mutate({ kind: "addBlocker", issueId })} />
    </View>
  );
}

function calendarDay(offsetDays: number): string {
  const date = new Date(Date.now() + offsetDays * DAY_MS);
  const pad = (value: number) => String(value).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

export function DateEditor({ theme, issue, onDone, field }: EditorProps & { field: "startDate" | "dueDate" }) {
  const compact = useCompactKeys();
  const colors = paletteOf(theme);
  const current = field === "dueDate" ? issue.details.dueDate : issue.details.startDate;
  const change = useIssueChange(issue.id, onDone);
  // The date typed, kept across a flip; until something is typed, the current date.
  const [typed, setTyped] = useStoredState<{ text: string } | null>(`${useTicketPickerKey(issue.id)}:query:${field}`, null, { afterFlip: true });
  const text = typed ? typed.text : (current ?? "");
  const setText = (next: string) => setTyped({ text: next });
  const valid = /^\d{4}-\d{2}-\d{2}$/.test(text.trim()) && !Number.isNaN(Date.parse(text.trim()));
  const save = (value: string | null) => change.mutate({ kind: field, value });
  return (
    <View style={{ gap: space[2] }}>
      <Options>
        <Option theme={theme} label="Today" selected={false} disabled={change.isPending} onPress={() => save(calendarDay(0))} />
        <Option theme={theme} label="Tomorrow" selected={false} disabled={change.isPending} onPress={() => save(calendarDay(1))} />
        <Option theme={theme} label="In a week" selected={false} disabled={change.isPending} onPress={() => save(calendarDay(7))} />
        {current && <Option theme={theme} label="Clear" selected={false} disabled={change.isPending} onPress={() => save(null)} />}
      </Options>
      <View style={{ flexDirection: "row", gap: space[2], alignItems: "center" }}>
        <View style={{ flex: 1 }}>
          <FilterInput theme={theme} value={text} onChange={setText} placeholder="YYYY-MM-DD" />
        </View>
        <Pressable
          accessibilityRole="button"
          accessibilityState={{ disabled: !valid || change.isPending }}
          disabled={!valid || change.isPending}
          onPress={() => save(text.trim())}
          style={{ ...buttonBox(compact), backgroundColor: valid ? colors.primary : colors.primaryDisabled }}
        >
          <Text style={{ ...buttonLabel, color: valid ? colors.primaryText : colors.textMuted }}>Set</Text>
        </Pressable>
      </View>
    </View>
  );
}
