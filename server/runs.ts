// Pure mapping for the ticket page's activity: `issue runs`, `issue run-messages` and
// `issue timeline --activity-only` JSON into the shapes the client draws. No Node or Paseo imports.
import type { ActivityEvent, RunEntry, TranscriptEntry } from "../shared/contracts.ts";
import { isActiveRun, type RawRun } from "./agents.ts";

interface Person {
  id?: string;
  name?: string;
}

export interface RawRunDetail extends RawRun {
  completed_at?: string | null;
  attribution?: { source?: string; evidence?: { kind?: string; ref_id?: string | null } | null; initiator?: Person | null; originator?: Person | null } | null;
  usage?: { input_tokens?: number; output_tokens?: number }[] | null;
}

export interface RawRunMessage {
  seq: number;
  type: string;
  tool?: string;
  content?: string;
  output?: string;
  input?: Record<string, unknown> | null;
  created_at?: string;
}

export interface RawActivity {
  id: string;
  type?: string;
  action?: string;
  actor_id?: string | null;
  actor_type?: string | null;
  actor_name?: string | null;
  created_at: string;
  details?: Record<string, unknown> | null;
}

const RESULT_LIMIT = 2_000;
const TRANSCRIPT_LIMIT = 200;
const STEP_LIMIT = 200;

function initiatorName(run: RawRunDetail): string | null {
  return run.attribution?.initiator?.name ?? run.attribution?.originator?.name ?? null;
}

function words(text: string): string {
  const spaced = text.replace(/_/g, " ").trim();
  return spaced.charAt(0).toUpperCase() + spaced.slice(1);
}

// What started a run, as the execution log shows it: "Initial run", "Comment by Sam".
export function triggerLabel(run: RawRunDetail, first: boolean): string {
  const kind = run.attribution?.evidence?.kind ?? "";
  const who = initiatorName(run);
  if (/mention/.test(kind)) return who ? `Mention by ${who}` : "Mention";
  if (/comment|reply/.test(kind)) return who ? `Comment by ${who}` : "Comment";
  if (first) return "Initial run";
  if (/assign/.test(kind)) return who ? `Assigned by ${who}` : "Assigned";
  if (run.trigger_summary) return run.trigger_summary;
  return kind ? words(kind) : "Run";
}

export function runTokens(run: RawRunDetail): number | null {
  if (!run.usage?.length) return null;
  return run.usage.reduce((sum, entry) => sum + (entry.input_tokens ?? 0) + (entry.output_tokens ?? 0), 0);
}

function oneLine(text: string, limit = STEP_LIMIT): string {
  const line = text.replace(/\s+/g, " ").trim();
  return line.length > limit ? `${line.slice(0, limit - 1)}…` : line;
}

// The most telling field of a tool call: the command, the file, the pattern.
function toolSubject(input: Record<string, unknown> | null | undefined): string | null {
  if (!input) return null;
  for (const key of ["command", "file_path", "path", "pattern", "query", "url", "description", "prompt"]) {
    const value = input[key];
    if (typeof value === "string" && value.trim()) return value;
  }
  return null;
}

// One line for the live run row: the command being run, or what the agent last said.
export function latestStep(messages: RawRunMessage[]): string | null {
  const ordered = [...messages].sort((a, b) => b.seq - a.seq);
  for (const message of ordered) {
    if (message.type === "tool_use") {
      const subject = toolSubject(message.input);
      return oneLine(subject ? subject : (message.tool ?? "Working"));
    }
    if (message.type === "text" && message.content?.trim()) return oneLine(message.content);
  }
  return null;
}

export function toTranscript(messages: RawRunMessage[]): TranscriptEntry[] {
  return [...messages]
    .sort((a, b) => a.seq - b.seq)
    .slice(-TRANSCRIPT_LIMIT)
    .flatMap((message): TranscriptEntry[] => {
      if (message.type === "tool_use") {
        return [{ seq: message.seq, kind: "tool", tool: message.tool ?? null, text: toolSubject(message.input) ?? "" }];
      }
      if (message.type === "tool_result") {
        const output = message.output ?? "";
        const text = output.length > RESULT_LIMIT ? `${output.slice(0, RESULT_LIMIT)}\n…` : output;
        return [{ seq: message.seq, kind: "result", tool: message.tool ?? null, text }];
      }
      if (message.type === "text" || message.type === "thinking") {
        return message.content?.trim() ? [{ seq: message.seq, kind: "text", tool: null, text: message.content }] : [];
      }
      return [];
    });
}

export function toRunEntries(runs: RawRunDetail[], people: Map<string, string>, steps: Map<string, string | null>): RunEntry[] {
  const oldestFirst = [...runs].sort((a, b) => a.created_at.localeCompare(b.created_at));
  return oldestFirst.map((run, index) => ({
    id: run.id,
    agentName: people.get(run.agent_id ?? "") ?? "Agent",
    status: run.status,
    trigger: triggerLabel(run, index === 0),
    createdAt: run.created_at,
    startedAt: run.started_at ?? null,
    completedAt: run.completed_at ?? null,
    tokens: runTokens(run),
    latestStep: isActiveRun(run.status) ? (steps.get(run.id) ?? null) : null,
    triggerCommentId: triggerCommentId(run),
  }));
}

// A run a comment started names it as its evidence ("comment", "comment_mention", replies).
export function triggerCommentId(run: RawRunDetail): string | null {
  const evidence = run.attribution?.evidence;
  return evidence?.ref_id && /comment|mention|reply/.test(evidence.kind ?? "") ? evidence.ref_id : null;
}

// Run outcomes come from `issue runs` (they carry the run id the transcript needs), so the
// timeline's own task records are dropped.
const RUN_ACTIONS = new Set(["task_completed", "task_failed"]);

function detail(details: Record<string, unknown> | null | undefined, key: string): string | null {
  const value = details?.[key];
  return typeof value === "string" && value ? value : null;
}

function nameIn(details: Record<string, unknown> | null | undefined, people: Map<string, string>, side: "from" | "to"): string | null {
  for (const key of [`${side}_name`, `${side}_id`, `${side}_assignee_id`, side]) {
    const value = detail(details, key);
    if (value) return people.get(value) ?? (key.endsWith("_id") ? null : value);
  }
  return null;
}

export function eventText(activity: RawActivity, people: Map<string, string>, statusNames: Map<string, string>): string {
  const details = activity.details;
  const from = detail(details, "from");
  const to = detail(details, "to");
  switch (activity.action) {
    case "created":
      return "created the issue";
    case "status_changed": {
      const name = (key: string | null) => (key ? (statusNames.get(key) ?? words(key)) : null);
      return from && to ? `changed status from ${name(from)} to ${name(to)}` : to ? `set status to ${name(to)}` : "changed the status";
    }
    case "priority_changed":
      return to ? `set priority to ${words(to)}` : "changed the priority";
    case "assignee_changed": {
      const assignee = nameIn(details, people, "to");
      if (assignee) return `assigned to ${assignee}`;
      return nameIn(details, people, "from") ? "removed the assignee" : "changed the assignee";
    }
    case "title_changed":
      return to ? `renamed the issue to "${oneLine(to, 80)}"` : "renamed the issue";
    case "description_updated":
      return "updated the description";
    case "start_date_changed":
      return to ? `set the start date to ${to.slice(0, 10)}` : "cleared the start date";
    case "due_date_changed":
      return to ? `set the due date to ${to.slice(0, 10)}` : "cleared the due date";
    default:
      return (activity.action ?? "updated the issue").replace(/_/g, " ");
  }
}

export function toActivityEvents(activities: RawActivity[], people: Map<string, string>, statusNames: Map<string, string>): ActivityEvent[] {
  return activities
    .filter((activity) => (activity.type ?? "activity") === "activity" && activity.action && !RUN_ACTIONS.has(activity.action))
    .map((activity) => ({
      id: activity.id,
      action: activity.action ?? "",
      actorName: activity.actor_name ?? people.get(activity.actor_id ?? "") ?? (activity.actor_type === "agent" ? "Agent" : "Someone"),
      actorIsAgent: activity.actor_type === "agent",
      at: activity.created_at,
      text: eventText(activity, people, statusNames),
    }));
}

// Runs that show a step: only work in flight needs its messages read.
export function runsNeedingSteps(runs: RawRunDetail[]): RawRunDetail[] {
  return runs.filter((run) => isActiveRun(run.status) && run.status !== "queued");
}
