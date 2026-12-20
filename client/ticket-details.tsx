import type { PluginTheme } from "@getpaseo/plugin";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { Platform, Pressable, Text, View } from "react-native";
import { focusNode } from "./choice-focus";
import type { issueRpc } from "../shared/contracts";
import { COLUMN_LABELS } from "./board";
import { formatTime } from "./format";
import { useIsLocal } from "./local";
import {
  BlockedByEditor,
  DateEditor,
  LabelsEditor,
  ParentEditor,
  PRIORITY_LABELS,
  PriorityEditor,
  ProjectEditor,
  useTicketPickerKey,
  type EditableField,
} from "./field-editors";
import { font, heights, panels, radii, space, weight } from "./tokens";
import { paletteOf } from "./palette";
import { useStoredState } from "./use-stored";
import { clearDrafts } from "./drafts";

type Issue = (typeof issueRpc)["output"]["_output"];

const STATUS_LABELS: Record<string, string> = { ...COLUMN_LABELS, cancelled: "Cancelled" };

function Chip({ theme, label, color }: { theme: PluginTheme; label: string; color?: string }) {
  const colors = paletteOf(theme);
  return (
    <View
      style={{
        flexDirection: "row",
        alignItems: "center",
        gap: space[1],
        paddingHorizontal: space[2],
        paddingVertical: space[0.5],
        borderRadius: radii.full,
        borderWidth: 1,
        borderColor: colors.border,
        backgroundColor: colors.surface,
      }}
    >
      {color && <View style={{ width: 8, height: 8, borderRadius: radii.sm, backgroundColor: color }} />}
      <Text style={{ color: colors.text, ...font.caption }}>{label}</Text>
    </View>
  );
}

// A property a keyboard shortcut opens for editing.
export interface FieldRequest {
  field: "status" | "assignee" | "priority" | "labels" | "dueDate" | "project";
  at: number;
}

const DETAIL_FIELDS = new Set<string>(["priority", "labels", "dueDate", "project"]);

// `panel`: the ticket page's properties panel, which draws its own frame and "Created by" line.
// `request`: a field a shortcut asked to edit (P, L, Shift+D, Shift+P); each new `at` opens its editor.
export function TicketDetails({ theme, issue, wide, panel = false, request }: { theme: PluginTheme; issue: Issue; wide: boolean; panel?: boolean; request?: FieldRequest | null }) {
  const colors = paletteOf(theme);
  const [width, setWidth] = useState(0);
  // Which editor is open, kept across a layout flip with the search typed in it (issue #187).
  const pickerKey = useTicketPickerKey(issue.id);
  const [editing, setEditingStored] = useStoredState<EditableField | null>(`${pickerKey}:editing`, null, { afterFlip: true });
  const setEditing = (field: EditableField | null) => {
    clearDrafts(`${pickerKey}:query:`);
    setEditingStored(field);
  };
  // A local ticket can't move between projects, and has no parents or blockers.
  const local = useIsLocal();
  useEffect(() => {
    if (request && DETAIL_FIELDS.has(request.field) && !(local && request.field === "project") && editing !== request.field) setEditing(request.field as EditableField);
  }, [request?.at]);
  const { details } = issue;
  const twoColumns = wide && !panel && width > 520;
  const rows: [string, ReactNode, EditableField?][] = [];
  const text = (value: string) => <Text style={{ color: colors.text, ...font.label }}>{value}</Text>;
  const empty = (value: string) => <Text style={{ color: colors.textMuted, ...font.label }}>{value}</Text>;
  const chips = (items: { label: string; color?: string }[]) => (
    <View style={{ flexDirection: "row", flexWrap: "wrap", gap: space[1] }}>
      {items.map((item) => (
        <Chip key={item.label} theme={theme} label={item.label} color={item.color} />
      ))}
    </View>
  );

  rows.push(["Priority", issue.priority !== "none" ? text(PRIORITY_LABELS[issue.priority] ?? issue.priority) : empty("Set priority"), "priority"]);
  rows.push([
    "Labels",
    details.labels.length ? chips(details.labels.map((label) => ({ label: label.name, color: label.color }))) : empty("Add labels"),
    "labels",
  ]);
  rows.push(["Project", details.project ? text(details.project) : empty("No project"), local ? undefined : "project"]);
  if (!local) rows.push(["Parent", details.parent ? text(`${details.parent.identifier} ${details.parent.title}`) : empty("No parent"), "parent"]);
  if (details.subIssues > 0) rows.push(["Sub-issues", text(String(details.subIssues))]);
  if (!local)
    rows.push([
    "Blocked by",
    details.blockedBy.length
      ? chips(details.blockedBy.map((item) => ({ label: `${item.identifier} · ${STATUS_LABELS[item.status] ?? item.status}` })))
      : empty("Nothing"),
    "blockedBy",
  ]);
  if (details.blocking.length)
    rows.push(["Blocking", chips(details.blocking.map((item) => ({ label: `${item.identifier} · ${STATUS_LABELS[item.status] ?? item.status}` })))]);
  if (details.stage !== null) rows.push(["Stage", text(String(details.stage))]);
  rows.push(["Start", details.startDate ? text(details.startDate) : empty("No start date"), "startDate"]);
  rows.push(["Due", details.dueDate ? text(details.dueDate) : empty("No due date"), "dueDate"]);
  for (const property of details.properties) rows.push([property.name, text(property.value)]);
  if (!panel) {
    if (details.createdBy) rows.push(["Created by", text(details.createdBy)]);
    rows.push(["Created", text(formatTime(details.createdAt))]);
    rows.push(["Updated", text(formatTime(details.updatedAt))]);
  }

  // Each field's button, to give focus back to when Esc closes its editor (issue #153).
  const buttons = useRef(new Map<EditableField, unknown>());
  const close = () => {
    const field = editing;
    setEditing(null);
    if (field) setTimeout(() => focusNode(buttons.current.get(field)), 0);
  };
  // Esc anywhere in an open editor closes it (react-native-web passes keydown through on a View).
  const escape =
    Platform.OS === "web"
      ? ({
          onKeyDown: (event: { key?: string; defaultPrevented?: boolean; preventDefault(): void; stopPropagation(): void }) => {
            if (event.key !== "Escape" || event.defaultPrevented) return;
            event.preventDefault();
            event.stopPropagation();
            close();
          },
        } as object)
      : {};
  const editorProps = { theme, issue, onDone: () => setEditing(null) };
  const editorLabel = rows.find(([, , field]) => field === editing)?.[0];

  return (
    <View style={{ gap: space[2] }}>
      <View
        onLayout={(event) => setWidth(event.nativeEvent.layout.width)}
        style={{ flexDirection: "row", flexWrap: "wrap", rowGap: panel ? space[1] : space[2], columnGap: space[4], padding: panel ? 0 : space[2.5], borderRadius: radii.lg, borderWidth: panel ? 0 : 1, borderColor: colors.border }}
      >
        {rows.map(([label, value, field]) => (
          // Multica's property rows: 32 high, the label in a column of its own.
          <View key={label} style={{ width: twoColumns ? "47%" : "100%", minHeight: panel ? heights.row : undefined, flexDirection: "row", alignItems: panel ? "center" : "flex-start", gap: space[2] }}>
            <Text style={{ width: panels.propertyLabel, color: colors.textMuted, ...font.label }}>{label}</Text>
            {field ? (
              <Pressable
                ref={(node) => void buttons.current.set(field, node)}
                accessibilityRole="button"
                accessibilityLabel={`Change ${label.toLowerCase()}`}
                accessibilityState={{ expanded: editing === field }}
                onPress={() => setEditing(editing === field ? null : field)}
                hitSlop={4}
                style={({ pressed }) => ({ flex: 1, borderRadius: radii.sm, backgroundColor: editing === field || pressed ? colors.pressed : "transparent" })}
              >
                {value}
              </Pressable>
            ) : (
              <View style={{ flex: 1 }}>{value}</View>
            )}
          </View>
        ))}
      </View>
      {editing && (
        <View {...escape} style={{ gap: space[2], padding: space[2.5], borderRadius: radii.lg, borderWidth: 1, borderColor: colors.selectedBorder }}>
          <View style={{ flexDirection: "row", alignItems: "center" }}>
            <Text style={{ ...font.body, flex: 1, color: colors.text, fontWeight: weight.semibold }}>{editorLabel}</Text>
            <Pressable accessibilityRole="button" accessibilityLabel={`Close ${editorLabel?.toLowerCase()} editor`} onPress={() => setEditing(null)} hitSlop={8}>
              <Text style={{ ...font.body, color: colors.link }}>Done</Text>
            </Pressable>
          </View>
          {editing === "priority" && <PriorityEditor key={request?.at ?? 0} {...editorProps} onClose={close} />}
          {editing === "labels" && <LabelsEditor {...editorProps} />}
          {editing === "project" && <ProjectEditor {...editorProps} />}
          {editing === "parent" && <ParentEditor {...editorProps} />}
          {editing === "blockedBy" && <BlockedByEditor {...editorProps} />}
          {editing === "startDate" && <DateEditor key="startDate" {...editorProps} field="startDate" />}
          {editing === "dueDate" && <DateEditor key="dueDate" {...editorProps} field="dueDate" />}
        </View>
      )}
    </View>
  );
}
