// A stand-in for the `multica` CLI. It answers the commands the plugin runs, always as JSON,
// from the state file in store.mjs. Unknown commands fail loudly so gaps are easy to spot.
import { appendFileSync, existsSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, join, relative, resolve } from "node:path";
import { bindUploads, saveUpload, uploadControl } from "./uploads.mjs";
import { WORKSPACES } from "./fixtures.mjs";
import { createIssue, findIssue, issueView, load, mutate, nextId, selectWorkspace } from "./store.mjs";
import { chatTaskRows } from "./chat.mjs";

const BOOLEAN_FLAGS = new Set([
  "active", "unread", "include-closed", "no-start", "unassign", "content-stdin", "description-stdin", "archived", "snoozed", "activity-only", "all", "read", "completed", "yes", "full", "steer-active", "allow-external-file",
]);
const ACTIVE = ["queued", "dispatched", "running", "waiting_local_directory"];

function parse(argv) {
  const positional = [];
  const flags = {};
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === "--") {
      positional.push(...argv.slice(i + 1));
      break;
    }
    if (arg.startsWith("--")) {
      const eq = arg.indexOf("=");
      if (eq !== -1) flags[arg.slice(2, eq)] = arg.slice(eq + 1);
      else if (BOOLEAN_FLAGS.has(arg.slice(2))) flags[arg.slice(2)] = true;
      // Repeatable, like the real CLI's (one path per flag).
      else if (arg === "--attachment") flags.attachment = [...(flags.attachment ?? []), argv[++i]];
      else flags[arg.slice(2)] = argv[++i];
    } else positional.push(arg);
  }
  return { positional, flags };
}

// Latency and failures for `issue comment add`, from a "comment-control.json" file beside the
// state file (read on every call, so a test can change it while the daemon runs):
//   { "delayMs": 8000 }   wait that long before answering
//   { "fail": "before" }  fail without posting
//   { "fail": "after" }   post, then fail anyway (the caller can't tell it was posted)
//   { "times": 2 }        apply to the next two calls only, then remove the file
//   { "readDelayMs": 2000 } every other command waits that long (slow reads beside a write)
//   { "listDelayMs": 2000 } only comment lists wait (activity after the ticket first renders)
//   { "projectListDelayMs": 2000 } only `project list` waits (a project tree slower than the pins)
function controlPath() {
  return join(dirname(process.env.FAKE_MULTICA_STATE || join(tmpdir(), "fake-multica-state.json")), "comment-control.json");
}

function readControl() {
  const path = controlPath();
  if (!existsSync(path)) return {};
  try {
    return JSON.parse(readFileSync(path, "utf8"));
  } catch {
    return {};
  }
}

function commentControl() {
  const path = controlPath();
  const control = readControl();
  if (typeof control.times === "number") {
    if (control.times <= 1) rmSync(path, { force: true });
    else writeFileSync(path, JSON.stringify({ ...control, times: control.times - 1 }));
  }
  return control;
}

function sleep(ms) {
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
}

// What Multica does with a member's comment (observed on a real server): it starts the agents the
// comment is for, each as a new run queued behind whatever that agent is doing. The ticket's agent
// assignee gets one for any comment; a mentioned agent gets one; so does an agent that already
// took part in the thread a reply goes to. A comment during a run is not added to that run.
function triggerAgents(state, issue, comment, steered = new Set()) {
  const agents = commentTargets(state, issue, comment);
  const now = new Date().toISOString();
  for (const agentId of agents) {
    if (steered.has(agentId)) continue;
    state.runs.push({
      id: nextId(state, "81"),
      agent_id: agentId,
      issue_id: issue.id,
      status: "queued",
      kind: "comment",
      trigger_comment_id: comment.id,
      attribution: { source: "direct_human", precise: true, evidence: { kind: "comment", ref_id: comment.id }, initiator: { id: state.me, name: state.profile?.name ?? "Member" } },
      usage: [],
      created_at: now,
      dispatched_at: null,
      started_at: null,
      completed_at: null,
      runtime_id: null,
      work_dir: null,
    });
  }
}

// The agents a member's comment is for.
function commentTargets(state, issue, comment) {
  const agents = new Set();
  if (issue.assignee_type === "agent" && issue.assignee_id) agents.add(issue.assignee_id);
  for (const match of comment.content.matchAll(/mention:\/\/agent\/([\w-]+)/g)) agents.add(match[1]);
  if (comment.parent_id) {
    for (const other of state.comments) {
      if ((other.id === comment.parent_id || other.parent_id === comment.parent_id) && other.author_type === "agent") agents.add(other.author_id);
    }
  }
  return new Set([...agents].filter((agentId) => state.agents.some((agent) => agent.id === agentId)));
}

// A running run takes added messages unless its agent is one the fixtures mark otherwise. As on a
// real server, only running runs carry `can_supplement` (and `supplement_capability`).
function runView(state, run) {
  // Multica keeps these ids on the run even after completion. Comment list omits them.
  const ids = (state.supplements ?? []).filter((item) => item.task_id === run.id).map((item) => item.comment_id);
  if (ids.length) run = { ...run, supplement_comment_ids: ids };
  if (run.status !== "running") return run;
  const can = !(state.noAddedMessages ?? []).includes(run.agent_id);
  return { ...run, can_supplement: can, ...(can ? { supplement_capability: "task-supplement-v1" } : {}) };
}

// `issue comment add --steer <run>` (issue #188), as a real 0.14.1 server does it: each agent the
// comment is for whose named run is running and takes added messages gets the comment in that turn
// (recorded in `supplements`, read by the turn at its next step) instead of a follow-up run; the
// others are queued as usual. The steered agents are mentioned in front of the text, and each run
// is reported on stderr and in `trigger_outcomes`.
function steerTargets(state, issue, content, steerRefs) {
  const report = [];
  const steered = new Set();
  const runs = steerRefs.map((ref) => findRun(state, ref, issue.id));
  const mentioned = [];
  for (const target of runs) {
    const agent = state.agents.find((item) => item.id === target.agent_id);
    mentioned.push(agent);
    if (runView(state, target).can_supplement) {
      steered.add(target.agent_id);
      report.push({ run: target, agent, status: "steered" });
    } else report.push({ run: target, agent, status: "queued" });
  }
  const prefix = mentioned.filter(Boolean).map((agent) => `[@${agent.name.replace(/[[\]]/g, "")}](mention://agent/${agent.id})`).join(" ");
  return { steered, report, content: prefix ? `${prefix} ${content}` : content };
}

function scriptedRuns() {
  const path = join(dirname(process.env.FAKE_MULTICA_STATE || join(tmpdir(), "fake-multica-state.json")), "stream-control.json");
  try {
    return Boolean(JSON.parse(readFileSync(path, "utf8")).runMs);
  } catch {
    return false;
  }
}

function startRun(state, issue, agentId, kind) {
  const now = new Date().toISOString();
  state.runs.push({ id: nextId(state, "81"), agent_id: agentId, issue_id: issue.id, status: "queued", kind, attribution: { source: "direct_human", precise: true, evidence: { kind }, initiator: { id: state.me, name: state.profile?.name ?? "Member" } }, usage: [], created_at: now, started_at: null, completed_at: null, runtime_id: null, work_dir: null });
}

function readStdin() {
  try {
    return readFileSync(0, "utf8");
  } catch {
    return "";
  }
}


// An activity record like the ones `issue timeline` returns, written by the logged-in user.
function recordActivity(state, issue, action, details) {
  state.activities ??= [];
  state.activities.push({ id: nextId(state, "61"), issue_id: issue.id, type: "activity", action, actor_type: "member", actor_id: state.me, actor_name: state.profile?.name ?? "Member", details, created_at: new Date().toISOString() });
}

// `issue timeline`: a "created" record, the stored activities, task records for finished runs and
// (without --activity-only) the comments, oldest first.
function timeline(state, issue, activityOnly) {
  const created = { id: `created-${issue.id}`, type: "activity", action: "created", actor_type: issue.creator_type, actor_id: issue.creator_id, details: {}, created_at: issue.created_at };
  const tasks = state.runs
    .filter((run) => run.issue_id === issue.id && (run.status === "completed" || run.status === "failed") && run.completed_at)
    .map((run) => ({ id: `task-${run.id}`, type: "activity", action: run.status === "completed" ? "task_completed" : "task_failed", actor_type: "agent", actor_id: run.agent_id, details: {}, created_at: run.completed_at }));
  const activities = (state.activities ?? []).filter((item) => item.issue_id === issue.id).map(({ issue_id: _issueId, ...item }) => item);
  const comments = activityOnly
    ? []
    : state.comments
        .filter((comment) => comment.issue_id === issue.id)
        .map((comment) => ({ id: comment.id, type: "comment", actor_type: comment.author_type, actor_id: comment.author_id, content: comment.content, parent_id: comment.parent_id, created_at: comment.created_at }));
  return [created, ...activities, ...tasks, ...comments].sort((a, b) => a.created_at.localeCompare(b.created_at));
}

function findRun(state, ref, issueRef) {
  const issue = issueRef ? findIssue(state, issueRef) : null;
  const matches = state.runs.filter((run) => (run.id === ref || run.id.startsWith(ref)) && (!issue || run.issue_id === issue.id));
  if (matches.length !== 1) throw new Error(matches.length ? `run "${ref}" is ambiguous` : `run "${ref}" not found`);
  return matches[0];
}

function touch(issue) {
  issue.updated_at = issue.last_activity_at = new Date().toISOString();
}

function setStatus(state, issue, key) {
  const status = state.statuses.find((item) => item.key === key);
  if (!status) throw new Error(`unknown status "${key}"`);
  issue.status = status.key;
  // Multica leaves status_name empty for its built-in statuses (issue #153).
  issue.status_name = status.is_system ? "" : status.name;
  issue.status_category = status.category;
  touch(issue);
}

function defaultWorkflow(state) {
  return {
    id: "workflow-default",
    workspace_id: state.workspace_id,
    name: "Default",
    description: "",
    is_default: true,
    owner_id: null,
    project_ids: state.projects.map((project) => project.id),
    steps: state.statuses.map((status) => ({ status_key: status.key, handler: { type: "none" }, instructions: "" })),
  };
}

const STATUS_RANK = { in_progress: 0, in_review: 1, todo: 2, blocked: 3, backlog: 4, done: 5, cancelled: 6 };

// Like `multica issue search`: titles, descriptions and comment bodies, case-insensitive. A bare
// number or a key-shaped query ("12", "LUM-12", any prefix) matches that ticket number and ranks
// first. match_source is the strongest field that matched (title, description, comment), and
// "comment" for a bare number ("title" for a key); description and comment hits carry the matching text as
// matched_description_snippet / matched_comment_snippet.
function searchIssues(state, query, includeClosed, limit) {
  const needle = query.trim().toLowerCase();
  const keyed = /^([a-z][a-z0-9]*-)?(\d+)$/i.exec(query.trim());
  const number = keyed?.[2];
  // A key ("LUM-12") is reported as a title match, a bare number as a comment one, as the real CLI does.
  const prefixed = Boolean(keyed?.[1]);
  const snippet = (text) => {
    const at = text.toLowerCase().indexOf(needle);
    // From the start of a word, about 40 characters before the hit.
    const back = Math.max(0, at - 40);
    const from = back === 0 ? 0 : text.indexOf(" ", back) + 1 || back;
    return `${from > 0 ? "…" : ""}${text.slice(from, at + needle.length + 60).replace(/\s+/g, " ").trim()}${at + needle.length + 60 < text.length ? "…" : ""}`;
  };
  const results = [];
  for (const issue of state.issues) {
    if (!includeClosed && (issue.status === "done" || issue.status === "cancelled")) continue;
    const byNumber = number !== undefined && String(issue.number) === String(Number(number));
    const description = issue.description ?? "";
    const comment = state.comments.find((item) => item.issue_id === issue.id && item.content.toLowerCase().includes(needle));
    let source = null;
    const extra = {};
    if (issue.title.toLowerCase().includes(needle)) source = "title";
    else if (description.toLowerCase().includes(needle)) {
      source = "description";
      extra.matched_description_snippet = snippet(description);
    } else if (comment) {
      source = "comment";
      extra.matched_comment_snippet = snippet(comment.content);
    } else if (byNumber) source = prefixed ? "title" : "comment";
    if (source) results.push({ issue: { ...issueView(state, issue), match_source: source, ...extra }, rank: byNumber ? 0 : { title: 1, description: 2, comment: 3 }[source], cancelled: issue.status === "cancelled" && !byNumber ? 1 : 0, status: STATUS_RANK[issue.status_category] ?? 7 });
  }
  // As the real server orders them (checked on a test instance, issue #154): cancelled tickets the
  // query doesn't name last, then how well it matched, then by status (open work before done), then
  // the newest first.
  return results
    .sort((a, b) => a.cancelled - b.cancelled || a.rank - b.rank || a.status - b.status || String(b.issue.last_activity_at ?? "").localeCompare(String(a.issue.last_activity_at ?? "")))
    .slice(0, limit)
    .map((entry) => entry.issue);
}

// Reading or archiving one notification applies to its whole ticket; one on no ticket is on its own.
function sameTicket(item, target) {
  return target.issue_id ? item.issue_id === target.issue_id : item.id === target.id;
}

function activeNotifications(state) {
  const now = new Date().toISOString();
  return state.notifications.filter((item) => !item.archived && !(item.snoozed_until && item.snoozed_until > now));
}

// Accepts what the plugin sends ("3h", "tomorrow", "1w", an RFC 3339 time) plus other durations.
function snoozeUntil(text) {
  const duration = /^(\d+)([mhdw])$/.exec(text);
  if (duration) {
    const unit = { m: 60_000, h: 3_600_000, d: 86_400_000, w: 604_800_000 }[duration[2]];
    return new Date(Date.now() + Number(duration[1]) * unit).toISOString();
  }
  if (text === "tomorrow") {
    const morning = new Date();
    morning.setDate(morning.getDate() + 1);
    morning.setHours(9, 0, 0, 0);
    return morning.toISOString();
  }
  const time = new Date(text);
  if (Number.isNaN(time.getTime())) throw new Error(`can't parse --until "${text}"`);
  // As the real CLI: a time in the past is refused, and so is one more than a year away.
  if (time.getTime() <= Date.now()) throw new Error("--until must be in the future");
  if (time.getTime() - Date.now() > 365 * 86_400_000) throw new Error("1 of 1 notifications could not be snoozed: until must be within a year");
  return time.toISOString();
}

function run(argv) {
  const { positional, flags } = parse(argv);
  // The real CLI reads anything after "--" as positional: a global flag there would silently be
  // part of a search query and the call would run on the default workspace. Fail loudly instead.
  const end = argv.indexOf("--");
  const stray = end === -1 ? [] : argv.slice(end + 1).filter((arg) => /^--(profile|workspace-id|output)(=|$)/.test(arg));
  if (stray.length) throw new Error(`fake multica: ${stray.join(", ")} after "--" would be read as an argument, not a flag`);
  if (process.env.FAKE_MULTICA_PARSED_LOG) {
    appendFileSync(process.env.FAKE_MULTICA_PARSED_LOG, `${JSON.stringify({ command: positional.slice(0, 2), profile: flags.profile ?? null, workspaceId: flags["workspace-id"] ?? null, output: flags.output ?? null })}\n`);
  }
  const [group, a, b, c] = positional;
  const command = [group, a].join(" ");
  if (!(command === "issue comment" && b === "add")) {
    const { readDelayMs, listDelayMs, projectListDelayMs } = readControl();
    const delay = command === "issue comment" && b === "list" ? listDelayMs ?? readDelayMs : command === "project list" ? projectListDelayMs ?? readDelayMs : readDelayMs;
    if (delay) sleep(delay);
  }
  // Global flags, like the real CLI: --profile picks a profile (and its default workspace),
  // --workspace-id a workspace.
  selectWorkspace({ workspaceId: flags["workspace-id"], profile: flags.profile });
  if (command === "workspace list") return WORKSPACES.map(({ id, name, slug }) => ({ id, name, slug }));
  const state = load();

  switch (command) {
    case "user profile":
      if (b === "get") return state.profile;
      break;
    case "workspace member":
      if (b === "list") return state.members;
      break;
    case "agent list":
      return state.agents;
    case "agent tasks": {
      const limit = Number(flags.limit ?? 20);
      // Chat turns are this agent's tasks too: kind "chat", issue_id "" (issue #157).
      return [...state.runs, ...chatTaskRows(state)]
        .filter((item) => item.agent_id === b)
        .sort((x, y) => y.created_at.localeCompare(x.created_at))
        .slice(0, limit);
    }
    case "runtime list":
      return state.runtimes;
    case "daemon status":
      // This machine's Multica daemon runs the "laptop" runtime (fixtures.mjs); the other is elsewhere.
      return { status: "running", daemon_id: "fake-daemon", device_name: "fake-device", workspaces: [{ id: state.workspace_id ?? WORKSPACES[0].id, runtimes: state.runtimes.filter((runtime) => runtime.status === "online").map((runtime) => runtime.id) }] };
    case "issue-status list":
      return state.statuses;
    case "label list":
      return state.labels;
    case "property list":
      return state.properties;
    case "project list":
      return state.projects;
    case "project get": {
      const project = state.projects.find((item) => item.id === b);
      if (!project) throw new Error(`project "${b}" not found`);
      return project;
    }
    case "project workflow":
      if (b === "get") return { project_id: c, uses_default: true, workflow: defaultWorkflow(state) };
      break;
    case "workflow get":
      return defaultWorkflow(state);
    case "issue list": {
      const limit = Number(flags.limit ?? 50);
      const offset = Number(flags.offset ?? 0);
      if (Boolean(flags["updated-since"]) !== Boolean(flags["updated-until"])) throw new Error("--updated-since and --updated-until go together");
      const since = flags["updated-since"] ? new Date(flags["updated-since"]).toISOString() : null;
      const until = flags["updated-until"] ? new Date(flags["updated-until"]).toISOString() : null;
      const all = state.issues
        .filter((issue) => !flags.project || issue.project_id === flags.project)
        .filter((issue) => !since || (issue.updated_at >= since && issue.updated_at < until));
      const fields = flags.fields ? String(flags.fields).split(",") : null;
      const pick = (issue) => (fields ? Object.fromEntries(fields.map((field) => [field, issue[field]])) : issue);
      const page = all.slice(offset, offset + limit).map((issue) => pick(issueView(state, issue)));
      return { issues: page, total: all.length, limit, offset, has_more: offset + limit < all.length };
    }
    case "issue get":
      return issueView(state, findIssue(state, b));
    case "issue runs": {
      const issue = findIssue(state, b);
      return state.runs.filter((item) => item.issue_id === issue.id && (!flags.active || ACTIVE.includes(item.status))).map((item) => runView(state, item));
    }
    case "issue timeline":
      return timeline(state, findIssue(state, b), Boolean(flags["activity-only"]));
    case "issue run-messages": {
      const target = findRun(state, b, flags.issue);
      const since = flags.since === undefined ? -1 : Number(flags.since);
      return (state.runMessages ?? []).filter((message) => message.task_id === target.id && message.seq > since).sort((x, y) => x.seq - y.seq);
    }
    case "issue cancel-task":
      return mutate((draft) => {
        const target = findRun(draft, b, flags.issue);
        // Like the real CLI: a run that already finished is answered unchanged. A queued one keeps
        // `dispatched_at` null, which is how a caller tells it was taken back before it started.
        if (!ACTIVE.includes(target.status)) return target;
        target.status = "cancelled";
        target.completed_at = new Date().toISOString();
        return target;
      });
    case "issue rerun-task":
      // Queues the run again with its trigger, as a real server does (the evidence becomes the
      // assignment; trigger_comment_id stays).
      return mutate((draft) => {
        const source = findRun(draft, b, flags.issue);
        const now = new Date().toISOString();
        const copy = { ...source, id: nextId(draft, "81"), status: "queued", attribution: { ...(source.attribution ?? {}), evidence: { kind: "issue_assignment", ref_id: source.issue_id } }, created_at: now, dispatched_at: null, started_at: null, completed_at: null, usage: [] };
        draft.runs.push(copy);
        return copy;
      });
    case "issue children": {
      const issue = findIssue(state, b);
      const children = state.issues.filter((item) => item.parent_issue_id === issue.id).map((item) => issueView(state, item));
      return { stages: [], unstaged: children, total: children.length };
    }
    case "issue pull-requests": {
      const issue = findIssue(state, b);
      return { pull_requests: state.pullRequests?.[issue.id] ?? [], auto_complete: { state: "off", issue_disabled: false, workspace_enabled: false, pull_request_ids: [], target_status: "" } };
    }
    case "issue search": {
      // A failing search on one host, for Search's per-host error row: a "fail-search" file beside the
      // state file (scripts/screenshot.mjs --only search creates it).
      if (existsSync(join(dirname(process.env.FAKE_MULTICA_STATE || join(tmpdir(), "fake-multica-state.json")), "fail-search"))) throw new Error("search is unavailable on this server (fake multica: fail-search)");
      const query = positional.slice(2).join(" ");
      return { issues: searchIssues(state, query, Boolean(flags["include-closed"]), Number(flags.limit ?? 20)) };
    }
    case "issue comment":
      if (b === "list") {
        if (readControl().failCommentList) throw new Error("comment list unavailable");
        const issue = findIssue(state, c);
        const all = state.comments.filter((comment) => comment.issue_id === issue.id);
        if (flags.since) return all.filter((comment) => Date.parse(comment.created_at) > Date.parse(flags.since));
        const byId = new Map(all.map((row) => [row.id, row]));
        const byTime = (a, b) => a.created_at.localeCompare(b.created_at) || a.id.localeCompare(b.id);
        const rootOf = (row) => {
          while (row.parent_id && byId.has(row.parent_id)) row = byId.get(row.parent_id);
          return row;
        };
        if (flags["roots-only"]) {
          const roots = new Map(all.filter((row) => !row.parent_id).map((row) => [
            row.id, { ...row, reply_count: 0, last_activity_at: row.created_at },
          ]));
          for (const reply of all.filter((row) => row.parent_id)) {
            const root = roots.get(rootOf(reply).id);
            if (!root) continue;
            root.reply_count++;
            if (reply.created_at > root.last_activity_at) root.last_activity_at = reply.created_at;
          }
          return [...roots.values()].map((root) => flags.summary && root.content.length > 120
            ? { ...root, content: root.content.slice(0, 120), content_truncated: true }
            : root);
        }
        let rows = all;
        if (flags.thread) {
          const target = byId.get(flags.thread);
          if (!target) return [];
          const root = rootOf(target);
          rows = all.filter((row) => rootOf(row) === root);
          if (flags.tail !== undefined) {
            const before = { created_at: flags.before, id: flags["before-id"] };
            const replies = rows.filter((row) => row !== root && (!before.created_at || byTime(row, before) < 0)).sort(byTime);
            const limit = Number(flags.tail);
            const page = replies.slice(Math.max(0, replies.length - limit));
            if (page.length && replies.length > page.length) {
              const oldest = page[0];
              process.stderr.write(`Next reply cursor: --before ${oldest.created_at} --before-id ${oldest.id}\n`);
            }
            return [root, ...page].map((row) => ({ ...row, created_at: row.created_at.replace(/\.\d+Z$/, "Z") }));
          }
        }
        if (flags.full) return rows;
        // Complete reads fold resolved threads to their root and last reply.
        const resolved = new Set(rows.filter((row) => row.resolved_at).map((row) => row.id));
        const last = new Map();
        for (const row of rows) if (resolved.has(row.parent_id)) last.set(row.parent_id, row.id);
        return rows.filter((row) => !resolved.has(row.parent_id) || last.get(row.parent_id) === row.id);
      }
      if (b === "delete") {
        // Like the real CLI: no --output flag, a line of text, and the runs the comment started
        // that are still in flight are cancelled. A comment with replies stays as a placeholder.
        if (flags.output !== undefined) throw new Error("unknown flag: --output");
        const removed = mutate((draft) => {
          const target = draft.comments.find((comment) => comment.id === c);
          if (!target) throw new Error(`comment "${c}" not found`);
          const now = new Date().toISOString();
          for (const run of draft.runs) {
            if (run.trigger_comment_id === target.id && ACTIVE.includes(run.status)) {
              run.status = "cancelled";
              run.completed_at = now;
            }
          }
          if (draft.comments.some((comment) => comment.parent_id === target.id)) Object.assign(target, { content: "", deleted_at: now });
          else draft.comments = draft.comments.filter((comment) => comment.id !== target.id);
          return target.id;
        });
        return { text: `Comment ${removed} deleted.` };
      }
      if (b === "add") {
        const content = flags["content-stdin"] ? readStdin() : String(flags.content ?? "");
        if (!content.trim()) throw new Error("comment content is empty");
        const control = commentControl();
        if (control.delayMs) sleep(control.delayMs);
        if (control.fail === "before") throw new Error("could not reach the Multica server (fake multica: comment-control fail before)");
        const key = flags["idempotency-key"] ?? null;
        // SWE-1658: `--attachment <path>` files, read before anything is posted (a path outside the
        // working directory needs --allow-external-file, as in the real CLI).
        const files = (flags.attachment ?? []).map((path) => {
          const full = resolve(process.cwd(), path);
          if (!flags["allow-external-file"] && relative(process.cwd(), full).startsWith("..")) throw new Error(`--attachment ${path} is outside the current working directory; pass --allow-external-file to allow it`);
          if (!existsSync(full)) throw new Error(`--attachment ${path}: no such file`);
          return { path, name: basename(full), bytes: readFileSync(full) };
        });
        if (flags.steer && files.length) throw new Error("Steering cannot carry attachments");
        const result = mutate((draft) => {
          const issue = findIssue(draft, c);
          draft.commentKeys ??= {};
          // Like the real CLI: a retry with the same key returns the comment already posted, and
          // uploads nothing.
          const earlier = key ? draft.comments.find((comment) => comment.id === draft.commentKeys[`${issue.id}:${key}`]) : null;
          if (earlier) {
            process.stderr.write(`Comment was already posted to issue ${issue.identifier} by an earlier attempt; not posted again.\n`);
            return earlier;
          }
          if (files.length && uploadControl().fail) throw new Error("upload failed: storage is unavailable (fake multica: upload-control fail)");
          const now = new Date().toISOString();
          const steer = flags.steer ? steerTargets(draft, issue, content, [].concat(flags.steer)) : null;
          const uploads = files.map((file) => saveUpload(draft, file.bytes, file.name, nextId));
          let text = steer ? steer.content : content;
          // A link to an attached path becomes the uploaded file's address.
          files.forEach((file, index) => (text = text.split(`](${file.path})`).join(`](${uploads[index].markdown_url})`)));
          const comment = { id: nextId(draft, "71"), issue_id: issue.id, parent_id: flags.parent ?? null, author_type: "member", author_id: draft.me, content: text, type: "comment", attachments: [], reactions: [], created_at: now, updated_at: now };
          if (uploads.length) {
            comment.attachments = bindUploads(draft, uploads.map((upload) => upload.id), { issue_id: issue.id, comment_id: comment.id });
            for (const file of files) process.stderr.write(`Uploaded ${file.path}\n`);
          }
          draft.comments.push(comment);
          if (key) draft.commentKeys[`${issue.id}:${key}`] = comment.id;
          triggerAgents(draft, issue, comment, steer?.steered);
          touch(issue);
          if (!steer) return comment;
          draft.supplements ??= [];
          for (const entry of steer.report) {
            if (entry.status === "steered") draft.supplements.push({ comment_id: comment.id, task_id: entry.run.id, agent_id: entry.run.agent_id, status: "delivered", content, created_at: now });
            process.stderr.write(
              entry.status === "steered"
                ? `Steered run ${entry.run.id} (${entry.agent?.name ?? "agent"}): added to the running turn, which reads it at its next step; the comment shows whether it was read, and offers a retry if it was not.\n`
                : `Not steered run ${entry.run.id} (${entry.agent?.name ?? "agent"}): queued; the agent handles this comment in a follow-up run.\n`,
            );
          }
          const supplements = steer.report.filter((entry) => entry.status === "steered").map((entry) => ({ agent_id: entry.run.agent_id, status: "pending", task_id: entry.run.id }));
          return {
            ...comment,
            ...(supplements.length ? { supplement_status: "pending", supplement_task_id: supplements[0].task_id, supplements } : {}),
            trigger_outcomes: steer.report.map((entry) => ({ reason_code: entry.status, status: entry.status, target_id: entry.run.agent_id, target_type: "agent" })),
          };
        });
        // Posted, but the caller never hears so: the outcome is unknown to it.
        if (control.fail === "after") throw new Error("connection reset after the request was sent (fake multica: comment-control fail after)");
        return result;
      }
      break;
    case "issue create": {
      const description = flags["description-stdin"] ? readStdin() : String(flags.description ?? "");
      return mutate((draft) => {
        // Like Multica: no second open ticket with the same title (case and spacing aside).
        const same = (text) => String(text ?? "").trim().replace(/\s+/g, " ").toLowerCase();
        const twin = !flags["allow-duplicate"] && draft.issues.find((issue) => !["done", "cancelled"].includes(issue.status) && same(issue.title) === same(flags.title ?? "Untitled"));
        if (twin) throw new Error(`Active duplicate issue exists: ${twin.identifier} ${twin.title} (status: ${twin.status}). Set allow_duplicate=true or use --allow-duplicate to create another.`);
        const issue = createIssue(draft, { title: String(flags.title ?? "Untitled"), description, projectId: flags.project || null, creatorId: draft.me });
        if (flags.status) setStatus(draft, issue, flags.status);
        if (flags.priority) issue.priority = String(flags.priority);
        if (flags["assignee-id"]) {
          const agent = draft.agents.find((item) => item.id === flags["assignee-id"]);
          const member = draft.members.find((item) => item.user_id === flags["assignee-id"]);
          if (!agent && !member) throw new Error(`no agent or member "${flags["assignee-id"]}"`);
          issue.assignee_id = flags["assignee-id"];
          issue.assignee_type = agent ? "agent" : "member";
          // With scripted runs on, an agent assigned at creation starts unless the ticket is in
          // Backlog, as Multica does (checked on a test instance, issue #154).
          if (agent && issue.status_category !== "backlog" && scriptedRuns()) startRun(draft, issue, issue.assignee_id, "assignment");
        }
        return issue;
      });
    }
    case "issue status":
      return mutate((draft) => {
        const issue = findIssue(draft, b);
        const from = issue.status;
        setStatus(draft, issue, c);
        if (from !== issue.status) recordActivity(draft, issue, "status_changed", { from, to: issue.status });
        return issueView(draft, issue);
      });
    case "issue assign":
      return mutate((draft) => {
        const issue = findIssue(draft, b);
        const from = issue.assignee_id;
        if (flags.unassign) {
          issue.assignee_id = null;
          issue.assignee_type = null;
        } else {
          const agent = draft.agents.find((item) => item.id === flags["to-id"]);
          const member = draft.members.find((item) => item.user_id === flags["to-id"]);
          if (!agent && !member) throw new Error(`no agent or member "${flags["to-id"]}"`);
          issue.assignee_id = flags["to-id"];
          issue.assignee_type = agent ? "agent" : "member";
        }
        // Multica records an assignment as {to_id, to_type} and records no activity for an unassign.
        if (from !== issue.assignee_id && issue.assignee_id) recordActivity(draft, issue, "assignee_changed", { to_id: issue.assignee_id, to_type: issue.assignee_type });
        // With scripted runs on (stream-control.json's runMs, issue #134), assigning an agent starts
        // it unless the ticket is in Backlog, as Multica does; otherwise the fixtures stay as they are.
        if (from !== issue.assignee_id && issue.assignee_type === "agent" && issue.status_category !== "backlog" && !flags["no-start"] && scriptedRuns()) startRun(draft, issue, issue.assignee_id, "assignment");
        touch(issue);
        return issueView(draft, issue);
      });
    case "issue update":
      return mutate((draft) => {
        const issue = findIssue(draft, b);
        const value = (key) => (flags[key] === "" ? null : flags[key]);
        if ("priority" in flags && (flags.priority || "none") !== issue.priority) {
          recordActivity(draft, issue, "priority_changed", { from: issue.priority, to: flags.priority || "none" });
          issue.priority = flags.priority || "none";
        }
        if ("project" in flags) issue.project_id = value("project");
        if (typeof flags.title === "string") {
          if (!flags.title.trim()) throw new Error("--title can't be empty");
          issue.title = flags.title;
        }
        if (flags["description-stdin"]) issue.description = readStdin();
        if ("parent" in flags) issue.parent_issue_id = value("parent") ? findIssue(draft, flags.parent).id : null;
        if ("due-date" in flags) issue.due_date = value("due-date");
        if ("start-date" in flags) issue.start_date = value("start-date");
        if (flags["blocked-by"]) {
          const blocker = findIssue(draft, flags["blocked-by"]);
          if (!issue.blocked_by.some((item) => item.id === blocker.id)) issue.blocked_by.push({ id: blocker.id, via: "manual" });
        }
        if (flags["remove-blocked-by"]) {
          const blocker = findIssue(draft, flags["remove-blocked-by"]);
          issue.blocked_by = issue.blocked_by.filter((item) => item.id !== blocker.id);
        }
        touch(issue);
        return issueView(draft, issue);
      });
    case "issue label":
      return mutate((draft) => {
        const issue = findIssue(draft, c);
        const labelId = positional[4];
        const label = draft.labels.find((item) => item.id === labelId);
        if (!label) throw new Error(`label "${labelId}" not found`);
        if (b === "add" && !issue.labels.some((item) => item.id === labelId)) issue.labels.push(label);
        else if (b === "remove") issue.labels = issue.labels.filter((item) => item.id !== labelId);
        else if (b !== "add") throw new Error(`unknown label command "${b}"`);
        touch(issue);
        return issueView(draft, issue);
      });
    case "inbox list": {
      const now = new Date().toISOString();
      let items = flags.archived
        ? state.notifications.filter((item) => item.archived)
        : flags.snoozed
          ? state.notifications.filter((item) => !item.archived && item.snoozed_until && item.snoozed_until > now)
          : activeNotifications(state);
      // Like the real CLI, --snoozed lists the snoozed tickets rather than their notifications: one
      // row each, with when it was snoozed and until when, and no time, type, actor or read state.
      if (flags.snoozed) {
        const newest = new Map();
        for (const item of items) if (!newest.has(item.issue_id) || item.created_at > newest.get(item.issue_id).created_at) newest.set(item.issue_id, item);
        return [...newest.values()]
          .map((item) => {
            const snoozedAt = item.snoozed_at ?? item.created_at;
            const updates = state.notifications.filter((other) => other.issue_id === item.issue_id && other.created_at > snoozedAt).length;
            const issue = state.issues.find((candidate) => candidate.id === item.issue_id);
            return { id: item.id, issue_id: item.issue_id, issue_identifier: issue?.identifier ?? "", title: issue?.title ?? "", snoozed_until: item.snoozed_until, snoozed_at: snoozedAt, updates };
          })
          .sort((x, y) => y.snoozed_at.localeCompare(x.snoozed_at));
      }
      // Like the real CLI, rows carry no severity; that is only on GET /api/inbox.
      if (flags.unread) items = items.filter((item) => !item.read);
      if (flags.type) items = items.filter((item) => item.type === flags.type);
      return items.sort((x, y) => y.created_at.localeCompare(x.created_at)).map(({ severity: _severity, ...item }) => {
        // Like the real CLI: each row has its ticket's title; one on no ticket (issue #157) keeps its own
        // title and has no issue_identifier at all.
        if (!item.issue_id) return { ...item, issue_project_id: null };
        const issue = state.issues.find((candidate) => candidate.id === item.issue_id);
        return { ...item, title: issue?.title ?? "", issue_identifier: issue?.identifier ?? "", issue_project_id: issue?.project_id ?? null };
      });
    }
    case "inbox count":
      return { unread: activeNotifications(state).filter((item) => !item.read).length, workspace_id: state.workspace_id, workspaces: [] };
    case "inbox read":
      return mutate((draft) => {
        if (flags.all) {
          if (!flags.yes) throw new Error("--all needs --yes");
          const live = new Set(activeNotifications(draft).map((item) => item.id));
          for (const item of draft.notifications) if (live.has(item.id)) item.read = true;
          return { ok: true };
        }
        // Ids (issue #138's scoped bulk): reading one notification reads its whole ticket, as the real CLI does.
        if (flags.issue === "") throw new Error("issue id is required");
        const targets = flags.issue ? [{ issue_id: findIssue(draft, flags.issue).id }] : positional.slice(2).map((id) => {
          const target = draft.notifications.find((item) => item.id === id);
          if (!target) throw new Error(`notification "${id}" not found`);
          return target;
        });
        if (targets.length === 0) throw new Error("inbox read needs notification ids, --issue or --all");
        for (const item of draft.notifications) if (targets.some((target) => sameTicket(item, target))) item.read = true;
        return { ok: true };
      });
    case "inbox archive":
      return mutate((draft) => {
        if (flags.all || flags.read || flags.completed) {
          if (!flags.yes) throw new Error("bulk archive needs --yes");
          const now = new Date().toISOString();
          const snoozed = (item) => item.snoozed_until && item.snoozed_until > now;
          const closed = (item) => ["done", "cancelled"].includes(draft.issues.find((issue) => issue.id === item.issue_id)?.status);
          const latestRead = new Map();
          for (const item of draft.notifications.filter((n) => !n.archived).sort((x, y) => x.created_at.localeCompare(y.created_at))) latestRead.set(item.issue_id ?? item.id, item.read);
          for (const item of draft.notifications) {
            if (item.archived) continue;
            const hit = flags.completed ? closed(item) : !snoozed(item) && (flags.all || latestRead.get(item.issue_id ?? item.id));
            if (hit) {
              item.archived = true;
              item.snoozed_until = null;
            }
          }
          return { ok: true };
        }
        // One or more ids, each archiving its whole ticket.
        const ids = positional.slice(2);
        if (ids.length === 0) throw new Error("inbox archive needs notification ids or a bulk flag");
        for (const id of ids) {
          const target = draft.notifications.find((item) => item.id === id);
          if (!target) throw new Error(`notification "${id}" not found`);
          for (const item of draft.notifications) if (sameTicket(item, target)) item.archived = true;
        }
        return { ok: true };
      });
    case "inbox unread":
      return mutate((draft) => {
        const target = draft.notifications.find((item) => item.id === b);
        if (!target) throw new Error(`notification "${b}" not found`);
        target.read = false;
        return { ok: true };
      });
    case "inbox unarchive":
      return mutate((draft) => {
        const target = draft.notifications.find((item) => item.id === b);
        if (!target) throw new Error(`notification "${b}" not found`);
        for (const item of draft.notifications) if (sameTicket(item, target)) item.archived = false;
        return { ok: true };
      });
    case "inbox unsnooze":
      return mutate((draft) => {
        const target = draft.notifications.find((item) => item.id === b);
        if (!target) throw new Error(`notification "${b}" not found`);
        if (!target.issue_id) throw new Error(`Failed ${target.id}: only notifications on an issue can be snoozed`);
        for (const item of draft.notifications) if (sameTicket(item, target)) {
          item.snoozed_until = null;
          item.read = false;
        }
        return { ok: true };
      });
    case "inbox snooze":
      return mutate((draft) => {
        const target = draft.notifications.find((item) => item.id === b);
        if (!target) throw new Error(`notification "${b}" not found`);
        if (!flags.until) throw new Error("--until is required");
        // Like the real CLI (it says "Snoozed 0 notifications" and exits 1).
        if (!target.issue_id) throw new Error(`Failed ${target.id}: only notifications on an issue can be snoozed`);
        const until = snoozeUntil(flags.until);
        const now = new Date().toISOString();
        for (const item of draft.notifications) if (item.issue_id === target.issue_id) Object.assign(item, { snoozed_until: until, snoozed_at: now });
        return { ok: true };
      });
  }
  throw new Error(`fake multica does not support "${positional.join(" ")}"`);
}

const argv = process.argv.slice(2);
if (process.env.FAKE_MULTICA_LOG) appendFileSync(process.env.FAKE_MULTICA_LOG, `${new Date().toISOString()} multica ${argv.join(" ")}\n`);
try {
  // Both config show and issue comment delete answer with plain text.
  const result = argv.join(" ") === "config show"
    ? { text: `server_url:    ${process.env.FAKE_MULTICA_SERVER_URL || "(not set)"}` }
    : run(argv);
  process.stdout.write(result && typeof result === "object" && Object.keys(result).length === 1 && typeof result.text === "string" ? `${result.text}\n` : `${JSON.stringify(result)}\n`);
} catch (error) {
  process.stderr.write(`${error.message}\n`);
  process.exitCode = 1;
}
