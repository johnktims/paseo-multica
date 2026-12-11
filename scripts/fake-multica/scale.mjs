// FAKE_MULTICA_SCALE=<n> (issue #128): grows the seeded workspace to n tickets with invented ones,
// for measuring the plugin with hundreds or thousands of tickets. The hand-written fixtures stay as
// they are (LUM-1 to LUM-22); the rest are spread over the same projects, statuses, people and
// labels, about a third with a short comment thread, a few linked to the fake gh's pull requests, a
// few with an agent queued or running and some with a notification in the inbox. Deterministic: the
// same n gives the same tickets.

const VERBS = ["Fix", "Add", "Remove", "Refactor", "Document", "Speed up", "Rename", "Test", "Migrate", "Simplify", "Audit", "Cache"];
const THINGS = [
  "the invoice export", "retry banner", "settings sync", "avatar upload", "nightly report", "search filters", "onboarding checklist",
  "webhook signer", "rate limiter", "session timeout", "dark mode toggle", "CSV import", "release notes page", "audit log",
  "feature flag cleanup", "map tiles", "push token refresh", "order history", "billing alerts", "image resizer", "date picker",
  "keyboard shortcuts", "status badge", "error copy", "empty states", "team invites", "API pagination", "health check",
];
const WHERE = ["on mobile", "for admins", "in the dashboard", "after login", "on slow networks", "in Safari", "for new users", "", "", ""];
const STATUS_SHARE = [["backlog", 20], ["todo", 20], ["in_progress", 10], ["in_review", 8], ["blocked", 3], ["done", 32], ["cancelled", 7]];
const PRIORITIES = ["none", "low", "medium", "high", "urgent"];
const LINES = [
  "Steps to reproduce are in the thread above.",
  "This shows up about once a day in the logs.",
  "Keep the old behaviour behind a flag until the next release.",
  "Measure before and after; the numbers go in the PR.",
  "Ask design for the final copy before merging.",
  "Covered by the integration suite once it lands.",
];
// [type, from an agent]: weighted by repetition.
const NOTIFICATION_KINDS = [
  ["new_comment", true], ["new_comment", true], ["new_comment", true], ["new_comment", false],
  ["mentioned", false], ["issue_assigned", false], ["status_changed", true], ["task_failed", true],
  ["task_completed", true], ["review_requested", false], ["priority_changed", false],
];
const REPLIES = ["Looking into it now.", "Pushed a first pass, tests are green.", "Can we split this into two tickets?", "Done on my side, over to review.", "Blocked on the API change.", "Thanks, merging after CI."];
const PR_URLS = [
  "https://github.com/lumen-demo/checkout-web/pull/101",
  "https://github.com/lumen-demo/checkout-web/pull/102",
  "https://github.com/lumen-demo/status-page/pull/7",
  "https://github.com/lumen-demo/mobile-app/pull/31",
];

function rng(seed) {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function uuid(kind, n) {
  return `${kind}000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
}

export function scaleTarget(env = process.env) {
  const n = Number(env.FAKE_MULTICA_SCALE);
  return Number.isFinite(n) && n > 0 ? Math.min(Math.trunc(n), 20_000) : 0;
}

// Adds tickets until the state has `target` of them. `prefix` is the workspace's key prefix.
export function scaleUp(state, target, now = Date.now(), prefix = "LUM") {
  const random = rng(target);
  const pick = (list) => list[Math.floor(random() * list.length)];
  const at = (minutesAgo) => new Date(now - minutesAgo * 60_000).toISOString();
  // Multica sends status_name empty for a built-in status (issue #153).
  const statusName = new Map(state.statuses.map((status) => [status.key, status.is_system ? "" : status.name]));
  const people = [
    ...state.members.map((member) => ["member", member.user_id]),
    ...state.agents.map((agent) => ["agent", agent.id]),
    [null, null],
    [null, null],
  ];
  const projects = [...state.projects.map((project) => project.id), null];
  const totalShare = STATUS_SHARE.reduce((sum, [, share]) => sum + share, 0);
  const statusFor = () => {
    let roll = random() * totalShare;
    for (const [key, share] of STATUS_SHARE) if ((roll -= share) < 0) return key;
    return "todo";
  };
  let comment = 0;
  let run = 0;
  let notification = 0;
  let running = 0;
  const start = state.issues.length;
  for (let index = start; index < target; index++) {
    const number = index + 1;
    const id = uuid("e2", number);
    const status = statusFor();
    const [assigneeType, assigneeId] = pick(people);
    const minutesAgo = Math.floor(random() ** 2 * 60 * 24 * 90) + 5;
    const labels = state.labels.filter(() => random() < 0.25);
    const where = pick(WHERE);
    const title = `${pick(VERBS)} ${pick(THINGS)}${where ? ` ${where}` : ""}`;
    const description = Array.from({ length: 1 + Math.floor(random() * 4) }, () => pick(LINES)).join("\n\n");
    const open = status !== "done" && status !== "cancelled";
    state.issues.push({
      id,
      workspace_id: state.workspace_id,
      number,
      identifier: `${prefix}-${number}`,
      title,
      description,
      status,
      status_name: statusName.get(status) ?? "",
      status_category: status,
      priority: pick(PRIORITIES),
      assignee_id: assigneeId,
      assignee_type: assigneeType,
      creator_id: state.me,
      creator_type: "member",
      project_id: pick(projects),
      parent_issue_id: null,
      labels,
      blocked_by: status === "blocked" ? [{ id: state.issues[Math.floor(random() * start)].id, via: "manual" }] : [],
      due_date: null,
      start_date: null,
      stage: null,
      properties: {},
      metadata: {},
      position: number,
      revision: 1,
      created_at: at(minutesAgo + 600),
      updated_at: at(minutesAgo),
      last_activity_at: at(minutesAgo),
    });
    if (random() < 0.33) {
      const count = 1 + Math.floor(random() * 4);
      let root = null;
      for (let c = 0; c < count; c++) {
        const [authorType, authorId] = c % 2 === 0 ? ["member", pick(state.members).user_id] : ["agent", pick(state.agents).id];
        const commentId = uuid("72", ++comment);
        state.comments.push({ id: commentId, issue_id: id, parent_id: root, author_type: authorType, author_id: authorId, content: pick(REPLIES), type: "comment", attachments: [], reactions: [], created_at: at(minutesAgo + count - c), updated_at: at(minutesAgo + count - c) });
        root ??= commentId;
      }
    }
    if (open && random() < 0.04) {
      state.pullRequests[id] = [{ url: pick(PR_URLS), number: 0 }].map((pr) => ({ ...pr, number: Number(pr.url.split("/").pop()) }));
    }
    const agentAssigned = assigneeType === "agent";
    if (agentAssigned && random() < 0.5) {
      // A finished run for many agent tickets; a handful still queued or running.
      const live = open && status === "in_progress" && running < 6;
      if (live) running += 1;
      const runStatus = live ? (running % 3 === 0 ? "queued" : "running") : random() < 0.85 ? "completed" : "failed";
      const started = live ? 2 + running : minutesAgo + 30;
      state.runs.push({
        id: uuid("82", ++run),
        agent_id: assigneeId,
        issue_id: id,
        status: runStatus,
        kind: "issue",
        attribution: { source: "direct_human", precise: true, evidence: { kind: "issue_assignment", ref_id: id }, initiator: { id: state.me, name: state.profile?.name ?? "Member" } },
        usage: [],
        created_at: at(started + 1),
        started_at: runStatus === "queued" ? null : at(started),
        completed_at: live ? null : at(started - 10),
        runtime_id: state.runtimes[0]?.id ?? null,
        work_dir: null,
      });
    }
    if (random() < 0.08) {
      // Mostly agents' replies, with the other kinds and people mixed in for the inbox filters (issue #138).
      const [type, fromAgent] = pick(NOTIFICATION_KINDS);
      const member = state.members.length ? pick(state.members) : null;
      const agent = pick(state.agents);
      const actor = fromAgent || !member ? { type: "agent", id: agent.id, name: agent.name } : { type: "member", id: member.user_id, name: member.name };
      state.notifications.push({
        id: uuid("92", ++notification),
        issue_id: id,
        type,
        actor_type: actor.type,
        actor_id: actor.id,
        actor: `${actor.type}:${actor.name}`,
        summary: type === "new_comment" || type === "mentioned" ? pick(REPLIES) : "",
        read: random() < 0.6,
        severity: "info",
        archived: false,
        snoozed_until: null,
        created_at: at(minutesAgo),
      });
    }
  }
  state.nextIssueNumber = Math.max(state.nextIssueNumber, target + 1);
  for (const project of state.projects) {
    const own = state.issues.filter((issue) => issue.project_id === project.id);
    project.issue_count = own.length;
    project.done_count = own.filter((issue) => issue.status === "done").length;
  }
  return state;
}
