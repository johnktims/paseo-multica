import type { PluginTheme } from "@getpaseo/plugin";
import { Icon } from "@getpaseo/plugin/client/ui";
import { useEffect, useRef, useState, type ReactNode, type Ref } from "react";
import { Pressable, Text, View, type View as ViewType } from "react-native";
import { focusNode } from "./choice-focus";
import { Spinner } from "./motion-views";
import type { issueRpc, RunEntry } from "../shared/contracts";
import { AssigneeOptions } from "./assignee-picker";
import { formatTime } from "./format";
import { StatusOptions } from "./status-picker";
import { Avatar } from "./avatar";
import { StatusIcon } from "./status-icon";
import { TicketDetails, type FieldRequest } from "./ticket-details";
import { ArchiveWorkspace } from "./ticket-heading";
import { useIsLocal } from "./local";
import { formatTokens, isActive, runDuration } from "./ticket-timeline";
import { font, heights, iconSize, panels, radii, space, weight } from "./tokens";
import { paletteOf } from "./palette";

type Issue = (typeof issueRpc)["output"]["_output"];

const RUN_STATE_ICONS: Record<string, string> = { queued: "Clock", completed: "CircleCheck", failed: "CircleX", cancelled: "CircleSlash" };

function Row({ theme, label, open, onPress, children, buttonRef }: { theme: PluginTheme; label: string; open: boolean; onPress(): void; children: ReactNode; buttonRef?: Ref<ViewType> }) {
  const colors = paletteOf(theme);
  return (
    <View style={{ flexDirection: "row", alignItems: "center", gap: space[2], minHeight: heights.row }}>
      <Text style={{ width: panels.propertyLabel, color: colors.textMuted, ...font.label }}>{label}</Text>
      <Pressable
        ref={buttonRef}
        accessibilityRole="button"
        accessibilityLabel={`Change ${label.toLowerCase()}`}
        accessibilityState={{ expanded: open }}
        onPress={onPress}
        hitSlop={4}
        style={({ pressed }) => ({
          flex: 1,
          flexDirection: "row",
          alignItems: "center",
          gap: space[1.5],
          minHeight: heights.button,
          paddingHorizontal: space[1.5],
          marginLeft: -space[1.5],
          borderRadius: radii.md,
          backgroundColor: open || pressed ? colors.pressed : "transparent",
        })}
      >
        {children}
      </Pressable>
    </View>
  );
}

// Status, assignee and the ticket's fields, then the execution log and who created it. The ticket
// page shows it as a side panel on wide layouts and as a collapsible section on phones.
export function TicketProperties({ theme, compact = false, issue, runs, now, request }: { theme: PluginTheme; compact?: boolean; issue: Issue; runs: RunEntry[]; now: number; request?: FieldRequest | null }) {
  const colors = paletteOf(theme);
  const [open, setOpen] = useState<"status" | "assignee" | null>(null);
  // S and A open the status and assignee pickers; the other fields' shortcuts go to TicketDetails.
  useEffect(() => {
    if (request?.field === "status" || request?.field === "assignee") setOpen(request.field);
  }, [request?.at]);
  const toggle = (picker: "status" | "assignee") => setOpen(open === picker ? null : picker);
  // Esc in the choices: close them and give focus back to the row that opens them (issue #153).
  const statusButton = useRef<ViewType>(null);
  const assigneeButton = useRef<ViewType>(null);
  const closeTo = (button: { current: ViewType | null }) => () => {
    setOpen(null);
    setTimeout(() => focusNode(button.current), 0);
  };
  const newestFirst = [...runs].reverse();
  const local = useIsLocal();
  const workspace = issue.details.properties.find((property) => property.name === "Workspace")?.value;
  const archived = workspace === "Archived";
  const draft = workspace?.startsWith("None yet") ?? false;
  return (
    <View style={{ gap: space[1] }}>
      <Row theme={theme} label="Status" open={open === "status"} onPress={() => toggle("status")} buttonRef={statusButton}>
        <StatusIcon theme={theme} category={issue.statusCategory} size={iconSize.sm} />
        <Text numberOfLines={1} style={{ color: colors.text, ...font.label }}>
          {issue.statusName}
        </Text>
      </Row>
      {open === "status" && <StatusOptions key={request?.at ?? 0} theme={theme} issueId={issue.id} currentKey={issue.statusKey} projectId={issue.projectId} onDone={() => setOpen(null)} onClose={closeTo(statusButton)} />}
      <Row theme={theme} label="Assignee" open={open === "assignee"} onPress={() => toggle("assignee")} buttonRef={assigneeButton}>
        {issue.assigneeName ? (
          <>
            <Avatar theme={theme} name={issue.assigneeName} agent={issue.assigneeType === "agent"} size={iconSize.md} />
            <Text numberOfLines={1} style={{ flex: 1, color: colors.text, ...font.label }}>
              {issue.assigneeName}
            </Text>
          </>
        ) : (
          <Text style={{ color: colors.textMuted, ...font.label }}>Unassigned</Text>
        )}
      </Row>
      {open === "assignee" && (
        <AssigneeOptions
          key={request?.at ?? 0}
          theme={theme}
          issueId={issue.id}
          statusCategory={issue.statusCategory}
          assigneeId={issue.assigneeId}
          agents={issue.agents}
          onDone={() => setOpen(null)}
          onClose={closeTo(assigneeButton)}
        />
      )}
      <TicketDetails theme={theme} issue={issue} wide={false} panel request={request} />

      <View style={{ height: 1, backgroundColor: colors.border, marginVertical: space[3] }} />
      <Text style={{ color: colors.text, fontWeight: weight.medium, ...font.label, marginBottom: space[1] }}>Execution log</Text>
      {newestFirst.length === 0 && <Text style={{ color: colors.textMuted, ...font.label }}>No runs yet.</Text>}
      {newestFirst.map((run) => {
        const active = isActive(run);
        const duration = runDuration(run, now);
        const detail = active
          ? run.status === "queued"
            ? "Queued"
            : duration
          : [duration, run.tokens !== null ? formatTokens(run.tokens) : null].filter(Boolean).join(" · ");
        return (
          <View key={run.id} accessibilityLabel={`${run.trigger}, ${run.agentName}, ${run.status}`} style={{ flexDirection: "row", alignItems: "center", gap: space[2], minHeight: heights.button }}>
            {active && run.status !== "queued" ? (
              <Spinner size={iconSize.sm} color={colors.working} />
            ) : (
              <Icon name={RUN_STATE_ICONS[run.status] ?? "Circle"} size={iconSize.sm} color={run.status === "failed" ? colors.danger : colors.textMuted} />
            )}
            <Text numberOfLines={1} style={{ flex: 1, color: colors.text, ...font.label }}>
              {run.trigger}
              <Text style={{ color: colors.textMuted }}> · {run.agentName}</Text>
            </Text>
            {detail ? <Text style={{ color: colors.textMuted, ...font.caption, fontVariant: ["tabular-nums"] }}>{detail}</Text> : null}
          </View>
        );
      })}

      <View style={{ height: 1, backgroundColor: colors.border, marginVertical: space[3] }} />
      <Text style={{ color: colors.textMuted, ...font.caption }}>
        {issue.details.createdBy ? `Created by ${issue.details.createdBy} · ` : "Created "}
        {formatTime(issue.details.createdAt)}
      </Text>
      <Text style={{ color: colors.textMuted, ...font.caption }}>Updated {formatTime(issue.details.updatedAt)}</Text>
      {local && !archived && <ArchiveWorkspace theme={theme} compact={compact} issueId={issue.id} identifier={issue.identifier} draft={draft} />}
    </View>
  );
}
