import type { PluginTheme } from "@getpaseo/plugin";
import { useRpc, useKey } from "./source";
import { Icon, Loading, Markdown, useToast } from "@getpaseo/plugin/client/ui";
import { Modal } from "./modal";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { ActivityIndicator, Platform, Pressable, Text, View } from "react-native";
import { cancelRunRpc, runTranscriptRpc, type Comment, type RunEntry, type Thread } from "../shared/contracts";
import { Composer } from "./ticket-composer";
import { runOutcome, runRowModel, timeAgo, type TimelineItem, type TimelineLine } from "./ticket-timeline";

// Named fonts first on web: a bare `monospace` can resolve to a font with no Latin glyphs on Linux.
const MONO = Platform.select({ ios: "Menlo", android: "monospace", default: 'ui-monospace, SFMono-Regular, Menlo, Consolas, "Liberation Mono", "DejaVu Sans Mono", monospace' });
const TRANSCRIPT_REFRESH_MS = 4_000;
const TRANSCRIPT_SHOWN = 40;

const EVENT_ICONS: Record<string, string> = {
  created: "CirclePlus",
  status_changed: "CircleDot",
  priority_changed: "SignalHigh",
  assignee_changed: "UserRound",
  title_changed: "Pencil",
  description_updated: "FileText",
  start_date_changed: "CalendarDays",
  due_date_changed: "CalendarDays",
};

const RUN_ICONS: Record<string, string> = { completed: "CircleCheck", failed: "CircleX", cancelled: "CircleSlash" };

export function Avatar({ theme, name, agent, size = 24 }: { theme: PluginTheme; name: string; agent: boolean; size?: number }) {
  const { colors } = theme;
  const initials = name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((part) => part[0]!.toUpperCase())
    .join("");
  return (
    <View
      style={{
        width: size,
        height: size,
        borderRadius: size / 2,
        alignItems: "center",
        justifyContent: "center",
        backgroundColor: agent ? colors.accent : colors.surface2,
      }}
    >
      {agent ? (
        <Icon name="Bot" size={Math.round(size * 0.6)} color={colors.accentForeground} />
      ) : (
        <Text style={{ color: colors.foreground, fontSize: Math.round(size * 0.42), fontWeight: "600" }}>{initials || "?"}</Text>
      )}
    </View>
  );
}

interface ActivityProps {
  theme: PluginTheme;
  compact: boolean;
  issueId: string;
  items: TimelineItem[];
  agents: { id: string; name: string }[];
  now: number;
  highlightCommentId?: string;
  onHighlightLayout?(target: View): void;
}

// The Activity section: event lines (grouped, older groups collapsed), comment cards with their own
// reply box, and a live row for each run in flight.
export function TicketActivity({ theme, compact, issueId, items, agents, now, highlightCommentId, onHighlightLayout }: ActivityProps) {
  const { colors } = theme;
  return (
    <View style={{ gap: 14 }}>
      <Text style={{ color: colors.foreground, fontSize: 15, fontWeight: "600" }}>Activity</Text>
      {items.length === 0 && <Text style={{ color: colors.foregroundMuted }}>No activity yet.</Text>}
      {items.map((item) => {
        if (item.kind === "lines") return <LinesGroup key={item.id} theme={theme} issueId={issueId} lines={item.lines} startCollapsed={item.collapsed} now={now} />;
        if (item.kind === "live") return <LiveRunRow key={item.id} theme={theme} compact={compact} issueId={issueId} run={item.run} now={now} />;
        return (
          <CommentCard
            key={item.id}
            theme={theme}
            issueId={issueId}
            thread={item.thread}
            agents={agents}
            now={now}
            highlightCommentId={highlightCommentId}
            onHighlightLayout={onHighlightLayout}
          />
        );
      })}
    </View>
  );
}

function LinesGroup({ theme, issueId, lines, startCollapsed, now }: { theme: PluginTheme; issueId: string; lines: TimelineLine[]; startCollapsed: boolean; now: number }) {
  const { colors } = theme;
  const [open, setOpen] = useState(!startCollapsed);
  return (
    <View style={{ gap: 8, paddingHorizontal: 4 }}>
      {startCollapsed && (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={`${open ? "Hide" : "Show"} ${lines.length} activities`}
          accessibilityState={{ expanded: open }}
          onPress={() => setOpen(!open)}
          hitSlop={4}
          style={{ flexDirection: "row", alignItems: "center", gap: 6, alignSelf: "flex-start" }}
        >
          <Icon name={open ? "ChevronDown" : "ChevronRight"} size={14} color={colors.foregroundMuted} />
          <Text style={{ color: colors.foregroundMuted, fontSize: 13 }}>{lines.length} activities</Text>
        </Pressable>
      )}
      {open && lines.map((line) => <Line key={line.id} theme={theme} issueId={issueId} line={line} now={now} />)}
    </View>
  );
}

function Line({ theme, issueId, line, now }: { theme: PluginTheme; issueId: string; line: TimelineLine; now: number }) {
  const { colors } = theme;
  const [transcript, setTranscript] = useState(false);
  const icon = line.kind === "event" ? (EVENT_ICONS[line.event.action] ?? "Activity") : (RUN_ICONS[line.run.status] ?? "Circle");
  const tint = line.kind === "run" && line.run.status === "failed" ? colors.statusDanger : colors.foregroundMuted;
  const actor = line.kind === "event" ? line.event.actorName : line.run.agentName;
  const text = line.kind === "event" ? line.event.text : runOutcome(line.run);
  const body = (
    <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
      <Icon name={icon} size={14} color={tint} />
      <Text style={{ flex: 1, color: colors.foregroundMuted, fontSize: 13 }}>
        <Text style={{ color: colors.foreground, fontWeight: "500" }}>{actor}</Text> {text}
        <Text> · {timeAgo(line.at, now)}</Text>
      </Text>
      {line.kind === "run" && <Icon name={transcript ? "ChevronDown" : "ChevronRight"} size={14} color={colors.foregroundMuted} />}
    </View>
  );
  if (line.kind === "event") return body;
  return (
    <View style={{ gap: 8 }}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={`${transcript ? "Hide" : "Show"} transcript of ${line.run.agentName}'s run`}
        accessibilityState={{ expanded: transcript }}
        onPress={() => setTranscript(!transcript)}
      >
        {body}
      </Pressable>
      {transcript && <Transcript theme={theme} issueId={issueId} runId={line.run.id} live={false} />}
    </View>
  );
}

function CommentView({ theme, comment, now, highlighted, small }: { theme: PluginTheme; comment: Comment; now: number; highlighted: boolean; small: boolean }) {
  const { colors } = theme;
  return (
    <View style={{ flexDirection: "row", gap: 10, padding: highlighted ? 6 : 0, margin: highlighted ? -6 : 0, borderRadius: 6, backgroundColor: highlighted ? colors.surface2 : "transparent" }}>
      <Avatar theme={theme} name={comment.authorName} agent={comment.authorIsAgent} size={small ? 22 : 26} />
      <View style={{ flex: 1, gap: 2, minWidth: 0 }}>
        <Text style={{ color: colors.foregroundMuted, fontSize: 13 }}>
          <Text style={{ color: colors.foreground, fontWeight: "600" }}>{comment.authorName}</Text> · {timeAgo(comment.createdAt, now)}
        </Text>
        <Markdown>{comment.content}</Markdown>
      </View>
    </View>
  );
}

interface CommentCardProps {
  theme: PluginTheme;
  issueId: string;
  thread: Thread;
  agents: { id: string; name: string }[];
  now: number;
  highlightCommentId?: string;
  onHighlightLayout?(target: View): void;
}

function CommentCard({ theme, issueId, thread, agents, now, highlightCommentId, onHighlightLayout }: CommentCardProps) {
  const { colors } = theme;
  const comments = [thread.root, ...thread.replies];
  return (
    <View style={{ gap: 12, padding: 12, borderRadius: 10, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.surface1 }}>
      {comments.map((comment, index) => {
        const highlighted = comment.id === highlightCommentId;
        return (
          <View
            key={comment.id}
            ref={highlighted ? (view) => void (view && onHighlightLayout?.(view)) : undefined}
            style={index > 0 ? { marginLeft: 12, paddingLeft: 12, borderLeftWidth: 2, borderLeftColor: colors.border } : undefined}
          >
            <CommentView theme={theme} comment={comment} now={now} highlighted={highlighted} small={index > 0} />
          </View>
        );
      })}
      <Composer
        theme={theme}
        issueId={issueId}
        parentId={thread.root.id}
        agents={agents}
        placeholder="Leave a reply…"
        accessibilityLabel={`Reply to ${thread.root.authorName}`}
      />
    </View>
  );
}

function LiveRunRow({ theme, compact, issueId, run, now }: { theme: PluginTheme; compact: boolean; issueId: string; run: RunEntry; now: number }) {
  const { colors } = theme;
  const model = runRowModel(run, now);
  const [transcript, setTranscript] = useState(false);
  const [confirming, setConfirming] = useState(false);
  // Wrapped in a View: a one-line Text that is itself the flex child collapses to zero height on web.
  const step = (
    <View style={{ flex: compact ? undefined : 1, minWidth: 0 }}>
      <Text
        numberOfLines={1}
        style={{
          color: model.state === "queued" ? colors.foregroundMuted : colors.foreground,
          fontFamily: model.state === "queued" || !run.latestStep ? undefined : MONO,
          fontSize: 13,
        }}
      >
        {model.step}
      </Text>
    </View>
  );
  return (
    <View
      accessibilityLabel={`${run.agentName} ${model.state === "queued" ? "queued" : "is working"}`}
      style={{ gap: 8, padding: 10, borderRadius: 10, borderWidth: 1, borderColor: model.state === "queued" ? colors.border : colors.accent, backgroundColor: colors.surface1 }}
    >
      <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
        <Avatar theme={theme} name={run.agentName} agent size={24} />
        <Text style={{ color: colors.foreground, fontWeight: "600" }}>{run.agentName}</Text>
        {model.state === "queued" ? (
          <Icon name="Clock" size={14} color={colors.foregroundMuted} />
        ) : (
          <ActivityIndicator size="small" color={colors.accent} />
        )}
        {compact ? <View style={{ flex: 1 }} /> : step}
        {model.elapsed && <Text style={{ color: colors.foregroundMuted, fontSize: 13, fontVariant: ["tabular-nums"] }}>{model.elapsed}</Text>}
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={transcript ? "Hide transcript" : "Show transcript"}
          accessibilityState={{ expanded: transcript }}
          onPress={() => setTranscript(!transcript)}
          hitSlop={6}
          style={({ pressed }) => ({ padding: 5, borderRadius: 6, backgroundColor: transcript || pressed ? colors.surface2 : "transparent" })}
        >
          <Icon name="ScrollText" size={16} color={colors.foregroundMuted} />
        </Pressable>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Stop run"
          onPress={() => setConfirming(true)}
          hitSlop={6}
          style={({ pressed }) => ({ padding: 5, borderRadius: 6, backgroundColor: pressed ? colors.surface2 : "transparent" })}
        >
          <Icon name="Square" size={15} color={colors.statusDanger} />
        </Pressable>
      </View>
      {compact && step}
      {transcript && <Transcript theme={theme} issueId={issueId} runId={run.id} live />}
      <StopRunDialog theme={theme} issueId={issueId} run={run} open={confirming} onClose={() => setConfirming(false)} />
    </View>
  );
}

function StopRunDialog({ theme, issueId, run, open, onClose }: { theme: PluginTheme; issueId: string; run: RunEntry; open: boolean; onClose(): void }) {
  const qk = useKey();
  const { colors } = theme;
  const cancel = useRpc(cancelRunRpc);
  const queryClient = useQueryClient();
  const toast = useToast();
  const stop = useMutation({
    mutationFn: () => cancel({ issueId, runId: run.id }),
    onSuccess: () => {
      onClose();
      toast.show(`Stopped ${run.agentName}'s run`, { variant: "success" });
      for (const key of ["activity", "comments", "issue"]) void queryClient.invalidateQueries({ queryKey: qk(key, issueId) });
      void queryClient.invalidateQueries({ queryKey: qk("issues") });
    },
    onError: (failure: Error) => toast.error(`Couldn't stop the run: ${failure.message}`),
  });
  return (
    <Modal title="Stop this run?" open={open} onOpenChange={(next) => !next && onClose()}>
      <Modal.Content>
        <Text style={{ color: colors.foreground }}>
          {run.status === "queued"
            ? `${run.agentName}'s queued run is cancelled before it starts.`
            : `${run.agentName} stops working on this ticket right away. Work it has not saved or posted is lost.`}
        </Text>
        <View style={{ flexDirection: "row", justifyContent: "flex-end", gap: 8 }}>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Keep running"
            onPress={onClose}
            style={{ paddingHorizontal: 14, paddingVertical: 8, borderRadius: 6, borderWidth: 1, borderColor: colors.border }}
          >
            <Text style={{ color: colors.foreground }}>Keep running</Text>
          </Pressable>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Confirm stop run"
            disabled={stop.isPending}
            onPress={() => stop.mutate()}
            style={{ flexDirection: "row", alignItems: "center", gap: 6, paddingHorizontal: 14, paddingVertical: 8, borderRadius: 6, backgroundColor: colors.statusDanger }}
          >
            <Icon name="Square" size={13} color={colors.accentForeground} />
            <Text style={{ color: colors.accentForeground, fontWeight: "600" }}>{stop.isPending ? "Stopping…" : "Stop run"}</Text>
          </Pressable>
        </View>
      </Modal.Content>
    </Modal>
  );
}

function Transcript({ theme, issueId, runId, live }: { theme: PluginTheme; issueId: string; runId: string; live: boolean }) {
  const qk = useKey();
  const { colors } = theme;
  const getTranscript = useRpc(runTranscriptRpc);
  const [all, setAll] = useState(false);
  const transcript = useQuery({
    queryKey: qk("transcript", runId),
    queryFn: () => getTranscript({ issueId, runId }),
    refetchInterval: live ? TRANSCRIPT_REFRESH_MS : false,
  });
  const entries = transcript.data ?? [];
  const shown = all ? entries : entries.slice(-TRANSCRIPT_SHOWN);
  return (
    <View style={{ gap: 6, padding: 10, borderRadius: 8, backgroundColor: colors.surface0, borderWidth: 1, borderColor: colors.border }}>
      {transcript.isPending && <Loading />}
      {transcript.error && <Text style={{ color: colors.statusDanger }}>{transcript.error.message}</Text>}
      {transcript.data?.length === 0 && <Text style={{ color: colors.foregroundMuted }}>No messages yet.</Text>}
      {shown.length < entries.length && (
        <Pressable accessibilityRole="button" accessibilityLabel="Show earlier messages" onPress={() => setAll(true)}>
          <Text style={{ color: colors.accent, fontSize: 13 }}>Show {entries.length - shown.length} earlier messages</Text>
        </Pressable>
      )}
      {shown.map((entry) =>
        entry.kind === "text" ? (
          <View key={entry.seq}>
            <Markdown>{entry.text}</Markdown>
          </View>
        ) : entry.kind === "tool" ? (
          <View key={entry.seq} style={{ flexDirection: "row", gap: 6, alignItems: "flex-start" }}>
            <Icon name="ChevronRight" size={14} color={colors.accent} />
            <Text style={{ flex: 1, color: colors.foreground, fontSize: 12, fontFamily: MONO }}>
              <Text style={{ fontWeight: "600" }}>{entry.tool ?? "Tool"}</Text>
              {entry.text ? `  ${entry.text}` : ""}
            </Text>
          </View>
        ) : (
          <Text key={entry.seq} numberOfLines={4} style={{ marginLeft: 20, color: colors.foregroundMuted, fontSize: 12, fontFamily: MONO }}>
            {entry.text || "(no output)"}
          </Text>
        ),
      )}
    </View>
  );
}
