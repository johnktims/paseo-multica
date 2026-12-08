// Invented data for the fake multica CLI. Nothing here comes from a real Multica workspace.
// Times are written as minutes before "now" and resolved when the state file is seeded, so
// relative labels ("5m ago") look the same on every run.

const WORKSPACE_ID = "0f000000-0000-4000-8000-000000000001";

function uuid(kind, n) {
  return `${kind}000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
}

export const ids = {
  workspace: WORKSPACE_ID,
  me: uuid("a1", 1),
  sam: uuid("a1", 2),
  priya: uuid("a1", 3),
  meMember: uuid("a2", 1),
  samMember: uuid("a2", 2),
  priyaMember: uuid("a2", 3),
  builder: uuid("b1", 1),
  reviewer: uuid("b1", 2),
  docsBot: uuid("b1", 3),
  samsHelper: uuid("b1", 4),
  runtimeLaptop: uuid("c1", 1),
  runtimeCloud: uuid("c1", 2),
};

const STATUSES = [
  ["backlog", "Backlog", "#6b7280"],
  ["todo", "Todo", "#6b7280"],
  ["in_progress", "In Progress", "#f59e0b"],
  ["in_review", "In Review", "#22c55e"],
  ["blocked", "Blocked", "#ef4444"],
  ["done", "Done", "#3b82f6"],
  ["cancelled", "Cancelled", "#6b7280"],
];

const PROJECTS = [
  { n: 1, title: "Checkout revamp", folder: 2, icon: "🛒" },
  { n: 2, title: "Search relevance", folder: 1, icon: "🔎" },
  { n: 3, title: "Status page", folder: 3, icon: "" },
  { n: 4, title: "iOS app", folder: 4, icon: "📱" },
  { n: 5, title: "Android app", folder: 4, icon: "🤖" },
  { n: 6, title: "Onboarding docs", folder: null, icon: "📚" },
];

const FOLDERS = [
  { n: 1, name: "Platform", parent: null },
  { n: 2, name: "Payments", parent: 1 },
  { n: 3, name: "Infrastructure", parent: 1 },
  { n: 4, name: "Mobile", parent: null },
];

const LABELS = [
  { n: 1, name: "bug", color: "#ef4444" },
  { n: 2, name: "feature", color: "#22c55e" },
  { n: 3, name: "tech debt", color: "#a855f7" },
  { n: 4, name: "design", color: "#0ea5e9" },
];

// [number, project, status, priority, assignee, title, description, minutesAgo, extras]
const ISSUES = [
  [1, 1, "in_progress", "high", "builder", "Retry failed card payments once before showing an error", "Card declines caused by network blips should get one silent retry.\n\nAcceptance:\n- one retry with the same idempotency key\n- the error copy only shows after the retry fails", 4, { labels: [1, 2, 3, 4], due: 2 }],
  [2, 1, "todo", "medium", "me", "Show the order summary above the fold on small screens", "On a 390px wide screen the total is below the fold. Move the summary card up.", 95, { labels: [4] }],
  [3, 1, "in_review", "high", "reviewer", "Split the checkout form into three steps", "Shipping, payment, review. Keep the cart editable from every step.", 30, { labels: [2], parent: 1 }],
  [4, 1, "blocked", "urgent", "builder", "Migrate saved cards to the new vault", "Waiting on the vault export from the payments provider.", 400, { blockedBy: [5] }],
  [5, 3, "todo", "high", null, "Export card tokens from the old vault", "Needs a maintenance window. Coordinate with support before scheduling.", 1500, {}],
  [6, 2, "in_progress", "medium", "docsBot", "Rank exact title matches above description matches", "Users searching for a ticket number expect that ticket first.", 12, { labels: [2] }],
  [7, 2, "backlog", "low", null, "Try trigram search for typo tolerance", "Spike only. Compare result quality on the sample queries list.", 9000, { labels: [3] }],
  [8, 2, "done", "medium", "builder", "Index comment text for search", "Comments are now part of the search index.", 2900, {}],
  [9, 3, "in_progress", "medium", "me", "Add a latency chart to the status page", "p50 and p95 for the API over the last 24 hours.", 60, { start: -1 }],
  [10, 3, "done", "low", "reviewer", "Move status page hosting to the static bucket", "", 20000, {}],
  [11, 3, "cancelled", "none", null, "Self-host the uptime checker", "Dropped in favour of the managed checker.", 30000, {}],
  [12, 4, "todo", "high", "builder", "Fix crash when rotating the camera screen", "Crash log attached in the thread. Reproduces on the simulator too.", 240, { labels: [1, 4] }],
  [13, 4, "in_review", "medium", "me", "Dark mode for the settings screen", "Use the theme tokens, not hard-coded colours.", 180, { labels: [4] }],
  [14, 5, "backlog", "medium", "samsHelper", "Adopt the new splash screen API", "", 7000, { labels: [3] }],
  [15, 5, "in_progress", "high", "reviewer", "Push notifications arrive twice after reinstall", "Probably two registrations for the same device id.", 45, { labels: [1] }],
  [16, 6, "todo", "low", "docsBot", "Write a getting started guide for new contributors", "Cover the local setup, the test commands and how to open a PR.", 600, {}],
  [17, null, "todo", "none", null, "Tidy up the shared drive", "No project yet.", 3000, {}],
  [18, 6, "done", "none", "me", "Publish the glossary page", "", 12000, {}],
];

const PEOPLE = {
  me: ["member", ids.me],
  sam: ["member", ids.sam],
  priya: ["member", ids.priya],
  builder: ["agent", ids.builder],
  reviewer: ["agent", ids.reviewer],
  docsBot: ["agent", ids.docsBot],
  samsHelper: ["agent", ids.samsHelper],
};

// [issue, key, parentKey, author, minutesAgo, content]
const COMMENTS = [
  [1, "c1", null, "me", 120, "@Builder please pick this up. The retry should reuse the idempotency key."],
  [1, "c2", "c1", "builder", 110, "On it. I found the payment client in the checkout service and will add the retry there."],
  [1, "c3", "c1", "builder", 20, "First pass is done. One question: should a retry also happen on a 502 from the gateway, or only on timeouts?"],
  [1, "c4", null, "sam", 15, "Only timeouts please. A 502 usually means the provider is down and retrying makes it worse."],
  [1, "c5", "c4", "builder", 4, "Understood, timeouts only. Updating the tests now."],
  [3, "c6", null, "reviewer", 35, "Review notes:\n- step two loses the coupon when you go back\n- the progress bar is not announced to screen readers"],
  [3, "c7", "c6", "me", 31, "Good catches. Can you fix the coupon one directly?"],
  [3, "c8", "c6", "reviewer", 30, "Yes, pushing a fix for the coupon. Leaving the accessibility note for you."],
  [6, "c9", null, "priya", 200, "Here are the ten queries I use to judge relevance: order 1042, refund policy, dark mode..."],
  [6, "c10", null, "docsBot", 12, "Exact identifier matches now rank first. Title matches next, then description, then comments."],
  [12, "c11", null, "sam", 250, "Crash log: NullPointer in CameraPreview.onConfigurationChanged after rotation."],
  [13, "c12", null, "me", 185, "Screenshots for light and dark are in the PR."],
  [15, "c13", null, "reviewer", 50, "I can reproduce it. The old token is never unregistered."],
  [15, "c14", "c13", "priya", 47, "That matches what support is seeing. Thanks!"],
];

// [issue, agent, status, startedMinutesAgo, completedMinutesAgo, summary]
const RUNS = [
  [1, "builder", "running", 6, null, "Reply from Sam Okafor"],
  [1, "builder", "completed", 112, 100, "Assigned by Alex Rivera"],
  [12, "builder", "running", 3, null, "Assigned by Alex Rivera"],
  [6, "docsBot", "running", 14, null, "Triggered by a comment"],
  [15, "reviewer", "queued", 1, null, "Mentioned by Priya Nair"],
  [3, "reviewer", "completed", 34, 29, "Review requested"],
  [3, "reviewer", "failed", 90, 85, "Review requested"],
  [8, "builder", "completed", 3000, 2950, "Assigned by Alex Rivera"],
  [10, "reviewer", "completed", 20100, 20050, "Assigned by Sam Okafor"],
  [16, "docsBot", "cancelled", 610, 605, "Assigned by Alex Rivera"],
];

// [issue, actor, minutesAgo, summary, read, type, extras]
// Types are Multica's: new_comment (an agent's reply too), mentioned, issue_assigned, task_failed,
// status_changed. extras: severity ("action_required" | "attention" | "info"; Multica schema; replies
// and mentions are info, a failed run is action_required), served by the fake API only, not the
// CLI, archived, snoozedMinutes (snoozed until then from now)
const NOTIFICATIONS = [
  [1, "builder", 4, "Understood, timeouts only. Updating the tests now.", false, "new_comment"],
  [1, "builder", 20, "First pass is done. One question: should a retry also happen on a 502?", false, "new_comment"],
  [3, "reviewer", 30, "Yes, pushing a fix for the coupon. Leaving the accessibility note for you.", false, "new_comment"],
  [3, "reviewer", 85, "The run stopped: the test command timed out.", false, "task_failed", { severity: "action_required" }],
  [6, "docsBot", 12, "Exact identifier matches now rank first.", false, "new_comment"],
  [15, "priya", 47, "That matches what support is seeing. Thanks!", false, "new_comment"],
  [12, "sam", 250, "Crash log: NullPointer in CameraPreview.onConfigurationChanged after rotation.", true, "new_comment"],
  [13, "reviewer", 600, "Status changed to In Review", true, "status_changed"],
  [8, "sam", 1500, "Assigned to you", true, "issue_assigned"],
  [10, "sam", 2900, "Can you take a look before the release?", false, "mentioned"],
  [16, "docsBot", 4000, "Draft is ready for review.", true, "new_comment", { archived: true }],
  [5, "priya", 900, "Pushing this to next sprint, ok?", false, "new_comment", { snoozedMinutes: 180 }],
];

export function seed(now = Date.now()) {
  const at = (minutesAgo) => new Date(now - minutesAgo * 60_000).toISOString();
  const day = (daysFromNow) => new Date(now + daysFromNow * 86_400_000).toISOString().slice(0, 10);
  const statusOf = new Map(STATUSES.map(([key, name]) => [key, name]));
  const projectId = (n) => (n === null ? null : uuid("d1", n));
  const issueId = (n) => uuid("e1", n);
  const labelById = new Map(LABELS.map((label) => [label.n, { id: uuid("f1", label.n), name: label.name, color: label.color }]));

  const issues = ISSUES.map(([n, project, status, priority, assignee, title, description, minutesAgo, extras]) => ({
    id: issueId(n),
    workspace_id: WORKSPACE_ID,
    number: n,
    identifier: `LUM-${n}`,
    title,
    description,
    status,
    status_name: statusOf.get(status),
    status_category: status,
    priority,
    assignee_id: assignee ? PEOPLE[assignee][1] : null,
    assignee_type: assignee ? PEOPLE[assignee][0] : null,
    creator_id: ids.me,
    creator_type: "member",
    project_id: projectId(project),
    parent_issue_id: extras.parent ? issueId(extras.parent) : null,
    labels: (extras.labels ?? []).map((label) => labelById.get(label)),
    blocked_by: (extras.blockedBy ?? []).map((other) => ({ id: issueId(other), via: "manual" })),
    due_date: extras.due === undefined ? null : day(extras.due),
    start_date: extras.start === undefined ? null : day(extras.start),
    stage: null,
    properties: {},
    metadata: {},
    position: n,
    revision: 1,
    created_at: at(minutesAgo + 600),
    updated_at: at(minutesAgo),
    last_activity_at: at(minutesAgo),
  }));

  const commentIds = new Map(COMMENTS.map(([, key], index) => [key, uuid("71", index + 1)]));
  const comments = COMMENTS.map(([issue, key, parent, author, minutesAgo, content]) => ({
    id: commentIds.get(key),
    issue_id: issueId(issue),
    parent_id: parent ? commentIds.get(parent) : null,
    author_type: PEOPLE[author][0],
    author_id: PEOPLE[author][1],
    content,
    type: "comment",
    attachments: [],
    reactions: [],
    created_at: at(minutesAgo),
    updated_at: at(minutesAgo),
  }));

  const runs = RUNS.map(([issue, agent, status, started, completed, summary], index) => ({
    id: uuid("81", index + 1),
    agent_id: PEOPLE[agent][1],
    issue_id: issueId(issue),
    status,
    kind: "issue",
    trigger_summary: summary,
    created_at: at(started + 1),
    started_at: status === "queued" ? null : at(started),
    completed_at: completed === null ? null : at(completed),
    runtime_id: ids.runtimeLaptop,
  }));

  const notifications = NOTIFICATIONS.map(([issue, actor, minutesAgo, summary, read, type, extras = {}], index) => ({
    id: uuid("91", index + 1),
    issue_id: issueId(issue),
    type,
    actor_type: PEOPLE[actor][0],
    actor: `${PEOPLE[actor][0]}:${nameOf(actor)}`,
    summary,
    read,
    severity: extras.severity ?? "info",
    archived: extras.archived ?? false,
    snoozed_until: extras.snoozedMinutes ? new Date(now + extras.snoozedMinutes * 60_000).toISOString() : null,
    created_at: at(minutesAgo),
  }));

  return {
    workspace_id: WORKSPACE_ID,
    me: ids.me,
    nextIssueNumber: ISSUES.length + 1,
    profile: { id: ids.me, name: "Alex Rivera", email: "alex@example.com", created_at: at(500000) },
    members: [
      { id: ids.meMember, user_id: ids.me, name: "Alex Rivera", email: "alex@example.com", role: "owner" },
      { id: ids.samMember, user_id: ids.sam, name: "Sam Okafor", email: "sam@example.com", role: "member" },
      { id: ids.priyaMember, user_id: ids.priya, name: "Priya Nair", email: "priya@example.com", role: "member" },
    ],
    agents: [
      agent(ids.builder, "Builder", ids.me, "private", [], ids.runtimeLaptop),
      agent(ids.reviewer, "Reviewer", ids.me, "private", [], ids.runtimeLaptop),
      agent(ids.docsBot, "Docs Bot", ids.sam, "public_to", [{ target_type: "workspace", target_id: WORKSPACE_ID }], ids.runtimeLaptop),
      agent(ids.samsHelper, "Sam's Helper", ids.sam, "private", [], ids.runtimeCloud),
    ],
    runtimes: [
      { id: ids.runtimeLaptop, name: "alex-laptop", status: "online", provider: "claude", owner_id: ids.me },
      { id: ids.runtimeCloud, name: "shared-runner", status: "offline", provider: "codex", owner_id: ids.sam },
    ],
    statuses: STATUSES.map(([key, name, color]) => ({
      id: `status-${key}`,
      key,
      name,
      description: "",
      category: key,
      color,
      icon: "",
      is_system: true,
      position: 0,
      archived_at: null,
    })),
    labels: [...labelById.values()],
    properties: [],
    projects: PROJECTS.map(({ n, title, icon }) => {
      const own = issues.filter((issue) => issue.project_id === projectId(n));
      const newest = own.map((issue) => issue.last_activity_at).sort().at(-1) ?? at(100000);
      return { id: projectId(n), workspace_id: WORKSPACE_ID, title, description: "", icon, status: "in_progress", priority: "none", issue_count: own.length, done_count: own.filter((issue) => issue.status === "done").length, last_activity_at: newest, created_at: at(400000), updated_at: newest, archived_at: null };
    }),
    folders: FOLDERS.map(({ n, name, parent }) => ({ id: uuid("d2", n), name, parent_id: parent ? uuid("d2", parent) : null })),
    filed: PROJECTS.filter((project) => project.folder !== null).map((project) => ({ project_id: projectId(project.n), folder_id: uuid("d2", project.folder) })),
    pins: [{ item_type: "project", item_id: projectId(1), position: 0 }],
    issues,
    comments,
    runs,
    notifications,
    counter: 1000,
  };
}

function nameOf(person) {
  return { me: "Alex Rivera", sam: "Sam Okafor", priya: "Priya Nair", builder: "Builder", reviewer: "Reviewer", docsBot: "Docs Bot", samsHelper: "Sam's Helper" }[person];
}

function agent(id, name, owner, permission, targets, runtime) {
  return { id, workspace_id: WORKSPACE_ID, name, description: "", owner_id: owner, permission_mode: permission, invocation_targets: targets, runtime_id: runtime, status: "idle", archived_at: null, model: "", visibility: "workspace" };
}
