import { seedAttachments } from "./attachments.mjs";
// Invented data for the fake multica CLI. Nothing here comes from a real Multica workspace.
// Times are written as minutes before "now" and resolved when the state file is seeded, so
// relative labels ("5m ago") look the same on every run.
import { seedChats } from "./chat.mjs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { addHeavy, heavyEnabled } from "./heavy.mjs";
import { scaleTarget, scaleUp } from "./scale.mjs";

const WORKSPACE_ID = "0f000000-0000-4000-8000-000000000001";
const OPS_WORKSPACE_ID = "0f000000-0000-4000-8000-000000000002";

// The workspaces the fake knows, each with its own state file and fixture set (see store.mjs).
// `multica workspace list` returns them; `--workspace-id` or a profile picks one.
export const WORKSPACES = [
  { id: WORKSPACE_ID, name: "Lumen", slug: "lumen", variant: "default" },
  { id: OPS_WORKSPACE_ID, name: "Operations", slug: "ops", variant: "ops" },
];

// Profiles the fake accepts (`--profile <name>`) and the workspace each one opens by default.
// Any other profile fails like an unconfigured one does.
export const PROFILES = { ops: OPS_WORKSPACE_ID };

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
  // On no ticket: the inbox filter still offers it, with 0 (issue #138).
  { n: 5, name: "security", color: "#f97316" },
];

// Pull requests linked in Multica, by ticket number. They live in the fake gh (scripts/fake-gh).
const LINKED_PRS = {
  1: ["https://github.com/lumen-demo/checkout-web/pull/101"],
  3: ["https://github.com/lumen-demo/checkout-web/pull/102"],
  9: ["https://github.com/lumen-demo/status-page/pull/7"],
  // Text shaped like real GitHub PRs, which once crashed the Conversation tab (issue: PR conversation crash).
  22: ["https://github.com/lumen-demo/status-page/pull/9"],
  // check-all's rotate set: the fake gh's 50-file checkout-web#103 (FAKE_GH_WIDE_PR), on a ticket no
  // other rotate step opens.
  ...(process.env.FAKE_GH_WIDE_PR === "1" ? { 16: ["https://github.com/lumen-demo/checkout-web/pull/103"] } : {}),
};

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
  [13, 4, "in_review", "medium", "me", "Dark mode for the settings screen", "Use the theme tokens, not hard-coded colours.\n\nPR: https://github.com/lumen-demo/mobile-app/pull/31", 180, { labels: [4] }],
  [14, 5, "backlog", "medium", "samsHelper", "Adopt the new splash screen API", "", 7000, { labels: [3] }],
  [15, 5, "in_progress", "high", "reviewer", "Push notifications arrive twice after reinstall", "Probably two registrations for the same device id.", 45, { labels: [1], due: -2 }],
  [16, 6, "todo", "low", "docsBot", "Write a getting started guide for new contributors", "Cover the local setup, the test commands and how to open a PR.", 600, {}],
  [17, null, "todo", "none", null, "Tidy up the shared drive", "No project yet.", 3000, {}],
  // Links in text (issue #126): a pull request, a ticket URL of the fake's app, bare keys, keys that
  // aren't tickets and a plain external link. Done, so nothing it names joins the pull request list.
  [18, 6, "done", "none", "me", "Publish the glossary page", "The glossary is live. It went out in https://github.com/lumen-demo/status-page/pull/7.\n\nFollow-ups: LUM-16 for the contributor guide, and https://app.multica.test/lumen/issues/LUM-9 for the latency terms. The style rules we used are at https://example.com/style-guide.\n\nNot tickets: UTF-8, HTTP-2, ISO-8601, and `LUM-1` in code.", 12000, {}],
  // A full Backlog column, so the board shows how many cards fit (issue #111).
  [19, 6, "backlog", "low", "docsBot", "Add diagrams to the contributor guide", "", 8000, {}],
  [20, 5, "backlog", "medium", null, "Show an offline banner on the order screen", "", 9500, { labels: [2] }],
  [21, null, "backlog", "none", null, "Rename the staging bucket", "", 11000, {}],
  [22, 4, "backlog", "low", "me", "Haptic feedback on long press", "", 13000, { labels: [4] }],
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
const longQuestion = "I reproduced the offline state after an order submission and added a banner above the receipt. The order stays visible while the app reconnects, and the banner goes away when the order syncs again. Should the banner offer a manual retry?";
const longReply = "The staging bucket has its new name. I updated the environment settings and the upload task, then checked the preview deployment and verified that all of the old references have been removed. The migration is complete.";
const blockedReply = "The vault export is still pending.";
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
  // Links in comments (issue #126), on the glossary ticket.
  [18, "c15", null, "sam", 11990, "Before this went out I read through the checkout copy in https://github.com/lumen-demo/checkout-web/pull/101/files#discussion_r9001 so the terms match. The order summary wording is LUM-2, and the coupon wording comes from LUM-3."],
  [18, "c16", null, "docsBot", 11980, "I checked every term against the product copy. Three entries changed:\n\n- *Idempotency key*: now says the key is reused on a retry.\n- *Summary card*: matches the wording in https://app.multica.test/lumen/issues/LUM-2.\n- *Vault*: links to the migration plan in LUM-4.\n\nThe sources I compared against are listed at https://example.com/glossary-sources."],
  [18, "c17", "c16", "me", 11970, "Thanks. Leave LUM-99 out of it, that one was never filed."],
  [18, "c18", null, "priya", 11960, "Support asked for a printable version. Not urgent; the web page covers what they need for now, and the search box finds every term by its first letters."],
  [20, "c19", null, "builder", 98, longQuestion],
  [21, "c20", null, "builder", 115, longReply],
  [4, "c21", null, "builder", 375, blockedReply],
];

// [issue, agent, status, startedMinutesAgo, completedMinutesAgo, trigger, tokens]
// trigger: [evidence kind, initiator] as in `issue runs` attribution (Multica sends no trigger_summary); tokens: [input, output] for finished runs.
const RUNS = [
  [1, "builder", "running", 6, null, ["comment", "sam"]],
  [1, "builder", "completed", 112, 100, ["issue_assignment", "me"], [48200, 3100]],
  [12, "builder", "running", 3, null, ["issue_assignment", "me"]],
  [6, "docsBot", "running", 14, null, ["comment", "priya"]],
  [15, "reviewer", "queued", 1, null, ["comment_mention", "priya"]],
  [3, "reviewer", "completed", 34, 29, ["comment", "me"], [31800, 2400]],
  [3, "reviewer", "failed", 90, 85, ["issue_assignment", "me"], [9100, 400]],
  [8, "builder", "completed", 3000, 2950, ["issue_assignment", "me"], [120400, 8800]],
  [10, "reviewer", "completed", 20100, 20050, ["issue_assignment", "sam"], [22000, 1500]],
  [16, "docsBot", "cancelled", 610, 605, ["issue_assignment", "me"], null],
];

// Where each run worked (issue #63), keyed by its row in RUNS (1-based): [on disk, runtime]. The
// directory is <FAKE_MULTICA_WORKDIRS>/<workspace slug>/<run id tail>/workdir; rows marked on disk
// are created when the state is seeded (store.mjs), the others are gone as Multica can leave them.
// "cloud" runs ran on another machine's runtime. Rows not listed have no directory (queued, cancelled).
const RUN_DIRS = {
  1: [true, "laptop"],
  2: [false, "laptop"],
  3: [true, "laptop"],
  4: [true, "laptop"],
  6: [true, "laptop"],
  7: [false, "laptop"],
  8: [false, "laptop"],
  9: [true, "cloud"],
};

export function workDirRoot() {
  return process.env.FAKE_MULTICA_WORKDIRS || join(tmpdir(), "fake-multica-runs");
}

// What agents did during a run, as `issue run-messages` returns it. Keyed by the run's row in RUNS (1-based).
// [minutesAgo, type, tool, payload]: payload is the text for "text", the input for "tool_use", the output for "tool_result".
const RUN_MESSAGES = {
  1: [
    [6, "text", null, "Sam wants timeouts only. Narrowing the retry condition and updating the tests."],
    [5.5, "tool_use", "Bash", { command: 'rg -n "isRetryable" services/checkout/src' }],
    [5.4, "tool_result", "Bash", "services/checkout/src/payments/client.ts:88:  if (isRetryable(error)) {\nservices/checkout/src/payments/retry.ts:12:export function isRetryable(error: PaymentError) {"],
    [4, "tool_use", "Edit", { file_path: "services/checkout/src/payments/retry.ts" }],
    [3.9, "tool_result", "Edit", "The file services/checkout/src/payments/retry.ts was updated."],
    [1, "tool_use", "Bash", { command: "npm test -- services/checkout/src/payments/retry.test.ts --reporter=dot" }],
  ],
  2: [
    [112, "text", null, "Reading the checkout payment client first."],
    [111, "tool_use", "Read", { file_path: "services/checkout/src/payments/client.ts" }],
    [110.5, "tool_result", "Read", "export class PaymentClient {\n  async charge(card: Card, amount: Money) {\n    ..."],
    [105, "tool_use", "Bash", { command: "npm test -- services/checkout" }],
    [101, "tool_result", "Bash", "Tests: 42 passed, 42 total"],
    [100, "text", null, "First pass is done. I asked in the thread whether 502s should retry too."],
  ],
  3: [
    [3, "text", null, "Looking at the crash log Sam posted."],
    [2, "tool_use", "Read", { file_path: "app/src/main/java/camera/CameraPreview.kt" }],
  ],
  4: [
    [14, "tool_use", "Bash", { command: "node scripts/score-queries.mjs --sample queries.txt" }],
    [13, "tool_result", "Bash", "exact id: 10/10\ntitle: 8/10"],
    [2, "tool_use", "Bash", { command: "node scripts/score-queries.mjs --sample queries.txt --weights title=2" }],
  ],
  6: [
    [34, "text", null, "Fixing the coupon that gets lost when going back to step two."],
    [32, "tool_use", "Edit", { file_path: "web/checkout/steps/ShippingStep.tsx" }],
    [31.9, "tool_result", "Edit", "The file web/checkout/steps/ShippingStep.tsx was updated."],
    [29, "text", null, "Pushed the coupon fix. The screen reader note is left for Alex."],
  ],
  7: [
    [90, "tool_use", "Bash", { command: "gh pr checkout 214" }],
    [89, "tool_result", "Bash", "error: could not find pull request 214"],
    [85, "text", null, "I could not find the pull request to review, so I stopped."],
  ],
};

// System events for `issue timeline`. Every ticket also gets a "created" event, and finished runs add
// task_completed / task_failed. [issue, action, actor, minutesAgo, details]; "@name" in details is that person's id.
const ACTIVITIES = [
  [1, "priority_changed", "me", 603, { from: "none", to: "high" }],
  [1, "assignee_changed", "me", 125, { to_id: "@builder", to_type: PEOPLE.builder[0] }],
  [1, "status_changed", "builder", 112, { from: "todo", to: "in_progress" }],
  [3, "priority_changed", "me", 628, { from: "none", to: "high" }],
  [3, "assignee_changed", "me", 95, { to_id: "@reviewer", to_type: PEOPLE.reviewer[0] }],
  [3, "status_changed", "reviewer", 89, { from: "todo", to: "in_progress" }],
  [3, "status_changed", "reviewer", 36, { from: "in_progress", to: "in_review" }],
  [6, "assignee_changed", "priya", 300, { to_id: "@docsBot", to_type: PEOPLE.docsBot[0] }],
  [6, "status_changed", "docsBot", 14, { from: "todo", to: "in_progress" }],
  [12, "assignee_changed", "me", 4, { to_id: "@builder", to_type: PEOPLE.builder[0] }],
  [15, "status_changed", "reviewer", 48, { from: "todo", to: "in_progress" }],
];

// [issue, actor, minutesAgo, summary, read, type, extras]
// Types are Multica's: new_comment (an agent's reply too), mentioned, issue_assigned, task_failed,
// status_changed. extras: severity ("action_required" | "attention" | "info"; Multica schema; replies
// and mentions are info, a failed run is action_required), served by the fake API only, not the
// CLI, archived, snoozedMinutes (snoozed until then from now)
const NOTIFICATIONS = [
  [1, "builder", 4, "Understood, timeouts only. Updating the tests now.", false, "new_comment"],
  [1, "builder", 20, "First pass is done. One question: should a retry also happen on a 502 from the gateway, or only on timeouts?", false, "new_comment"],
  [3, "reviewer", 30, "Yes, pushing a fix for the coupon. Leaving the accessibility note for you.", false, "new_comment"],
  [3, "reviewer", 85, "The run stopped: the test command timed out.", false, "task_failed", { severity: "action_required" }],
  [6, "docsBot", 12, "Exact identifier matches now rank first.", false, "new_comment"],
  [15, "priya", 47, "That matches what support is seeing. Thanks!", false, "new_comment"],
  [12, "sam", 250, "Crash log: NullPointer in CameraPreview.onConfigurationChanged after rotation.", true, "new_comment"],
  [13, "reviewer", 600, "Set status to In Review", true, "status_changed"],
  [8, "sam", 1500, "Assigned to you", true, "issue_assigned"],
  [9, "reviewer", 330, "Run failed: the test runner timed out", false, "task_failed"],
  [10, "sam", 2900, "Can you take a look before the release?", false, "mentioned"],
  [16, "docsBot", 4000, "Draft is ready for review.", true, "new_comment", { archived: true }],
  [5, "priya", 900, "Pushing this to next sprint, ok?", false, "new_comment", { snoozedMinutes: 180 }],
  // Inbox filters (issue #138): every type group (assignments, reviews, issue changes, agent runs,
  // a kind no group knows), a ticket in no project, and more actors, statuses and projects.
  [2, "sam", 140, "Assigned to you", false, "issue_assigned"],
  [11, "builder", 380, "Waiting on the vault export before it can go on.", true, "agent_blocked", { severity: "action_required" }],
  [7, "priya", 2000, "Asked for your review", false, "review_requested"],
  [14, "samsHelper", 6500, "Changed the priority", true, "priority_changed"],
  [19, "docsBot", 7900, "Diagrams added to the guide.", true, "task_completed"],
  [17, "docsBot", 2950, "Created the ticket from your prompt", true, "quick_create_done"],
  [20, "builder", 98, longQuestion, false, "new_comment"],
  [21, "builder", 115, longReply, false, "new_comment"],
  [22, "docsBot", 120, "", false, "issue_created"],
  [4, "builder", 375, blockedReply, false, "new_comment"],
];

// FAKE_MULTICA_FIXTURES picks a fixture set, so two dev hosts (or two connections) look different:
// "default" (LUM, the set above) or "ops" (another workspace: OPS keys, other titles and projects,
// notifications a few minutes apart from the default set's so merged lists interleave).
const VARIANTS = {
  ops: {
    prefix: "OPS",
    workspaceName: "Operations",
    workspaceId: OPS_WORKSPACE_ID,
    shiftMinutes: 3,
    projects: ["Billing service", "Data pipeline", "Incident tooling", "Desktop app", "Web app", "Runbooks"],
    titles: {
      1: "Page the on-call when the billing export stalls",
      2: "Shorten the nightly pipeline window",
      3: "Add a runbook link to every alert",
      4: "Rotate the warehouse credentials",
      5: "Archive last year's incident reports",
      6: "Deduplicate events in the ingest queue",
      7: "Evaluate a columnar store for analytics",
      8: "Retry webhook deliveries with backoff",
      9: "Graph queue depth on the ops dashboard",
      10: "Move cron jobs to the scheduler",
      11: "Replace the legacy pager integration",
      12: "Fix the desktop app's update loop",
      13: "Keyboard shortcuts for the incident view",
      14: "Bundle size budget for the web app",
      15: "Login loops after a password reset",
      16: "Write the incident commander guide",
      17: "Clean up unused dashboards",
      18: "Publish the escalation policy",
      19: "Diagram the alert routing",
      20: "Silence alerts during deploys",
      21: "Rename the logs bucket",
      22: "Tag hosts by owning team",
    },
  },
};

export function seed(now = Date.now(), variant = process.env.FAKE_MULTICA_FIXTURES) {
  const state = seedDefault(now);
  const alt = VARIANTS[variant ?? ""];
  Object.assign(state, seedChats(now, ids, ids.me, alt ? "ops" : "default"));
  if (process.env.FAKE_MULTICA_ATTACHMENTS === "1") seedAttachments(state, !!alt);
  setWorkDirs(state, alt ? "ops" : "lumen");
  const scale = scaleTarget();
  if (scale > state.issues.length) scaleUp(state, scale, now);
  if (heavyEnabled()) addHeavy(state, now);
  if (!alt) return state;
  state.workspace_name = alt.workspaceName;
  state.workspace_id = alt.workspaceId;
  state.issuePrefix = alt.prefix;
  for (const issue of state.issues) {
    issue.identifier = `${alt.prefix}-${issue.number}`;
    issue.title = alt.titles[issue.number] ?? issue.title;
  }
  state.projects.forEach((project, index) => (project.title = alt.projects[index] ?? project.title));
  // A label only this workspace has (the merged inbox filter tags it with its host), on OPS-1.
  const onCall = { id: uuid("f1", 90), name: "on-call", color: "#e11d48" };
  state.labels.push(onCall);
  state.issues.find((issue) => issue.number === 1)?.labels.push(onCall);
  const shift = (value) => new Date(Date.parse(value) - alt.shiftMinutes * 60_000).toISOString();
  for (const item of state.notifications) item.created_at = shift(item.created_at);
  return state;
}

// Fills in each run's work_dir and lists the ones that exist on disk (store.mjs creates them).
function setWorkDirs(state, slug) {
  state.existingWorkDirs = [];
  state.runs.forEach((run, index) => {
    const entry = RUN_DIRS[index + 1];
    if (!entry) return;
    run.work_dir = join(workDirRoot(), slug, run.id.slice(-8), "workdir");
    if (entry[0]) state.existingWorkDirs.push(run.work_dir);
  });
}

function seedDefault(now) {
  const at = (minutesAgo) => new Date(now - minutesAgo * 60_000).toISOString();
  const day = (daysFromNow) => new Date(now + daysFromNow * 86_400_000).toISOString().slice(0, 10);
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
    // Every fixture status is built in, and Multica sends their status_name empty (issue #153).
    status_name: "",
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

  const runs = RUNS.map(([issue, agent, status, started, completed, [evidence, initiator], tokens], index) => ({
    id: uuid("81", index + 1),
    agent_id: PEOPLE[agent][1],
    issue_id: issueId(issue),
    status,
    kind: "issue",
    attribution: { source: "direct_human", precise: true, evidence: { kind: evidence, ref_id: issueId(issue) }, initiator: { id: PEOPLE[initiator][1], name: nameOf(initiator) } },
    usage: tokens ? [{ provider: "claude", model: "invented-model", input_tokens: tokens[0], output_tokens: tokens[1], cache_read_tokens: 0, cache_write_tokens: 0 }] : [],
    created_at: at(started + 1),
    started_at: status === "queued" ? null : at(started),
    completed_at: completed === null ? null : at(completed),
    runtime_id: RUN_DIRS[index + 1]?.[1] === "cloud" ? ids.runtimeCloud : ids.runtimeLaptop,
    work_dir: null,
  }));
  // A Quick Create that failed (issue #157), as Multica keeps it: a task of kind "quick_create" with
  // `issue_id: ""` and its failure_reason; the inbox gets a "Quick create failed" notification on no
  // ticket (below).
  runs.push({
    id: uuid("81", 90),
    agent_id: PEOPLE.samsHelper[1],
    issue_id: "",
    status: "failed",
    kind: "quick_create",
    attribution: { source: "direct_human", precise: true, evidence: { kind: "quick_create" }, initiator: { id: PEOPLE.me[1], name: nameOf("me") } },
    usage: [],
    created_at: at(51),
    started_at: at(51),
    completed_at: at(50),
    failure_reason: "agent_error",
    runtime_id: ids.runtimeLaptop,
  });

  let messageCount = 0;
  const runMessages = Object.entries(RUN_MESSAGES).flatMap(([row, messages]) =>
    messages.map(([minutesAgo, type, tool, payload], index) => {
      const run = runs[Number(row) - 1];
      const message = { task_id: run.id, issue_id: run.issue_id, seq: index + 1, type, created_at: at(minutesAgo) };
      messageCount += 1;
      if (type === "text") return { ...message, content: payload };
      if (type === "tool_use") return { ...message, tool, call_id: `call-${messageCount}`, input: payload };
      return { ...message, tool, call_id: `call-${messageCount - 1}`, output: payload };
    }),
  );

  const person = (value) => (typeof value === "string" && value.startsWith("@") ? PEOPLE[value.slice(1)][1] : value);
  const activities = ACTIVITIES.map(([issue, action, actor, minutesAgo, details], index) => ({
    id: uuid("61", index + 1),
    issue_id: issueId(issue),
    type: "activity",
    action,
    actor_type: PEOPLE[actor][0],
    actor_id: PEOPLE[actor][1],
    actor_name: nameOf(actor),
    details: Object.fromEntries(Object.entries(details).map(([key, value]) => [key, person(value)])),
    created_at: at(minutesAgo),
  }));

  const notifications = NOTIFICATIONS.map(([issue, actor, minutesAgo, summary, read, type, extras = {}], index) => ({
    id: uuid("91", index + 1),
    issue_id: issueId(issue),
    type,
    actor_type: PEOPLE[actor][0],
    actor_id: PEOPLE[actor][1],
    actor: `${PEOPLE[actor][0]}:${nameOf(actor)}`,
    ...(summary ? { summary: summary.length > 200 ? summary.slice(0, 199) + "…" : summary } : {}),
    // Multica links a comment notification to its comment; other kinds have no comment_id.
    ...(type === "new_comment" && comments.some((comment) => comment.issue_id === issueId(issue) && comment.content === summary)
      ? { comment_id: comments.find((comment) => comment.issue_id === issueId(issue) && comment.content === summary).id }
      : {}),
    read,
    severity: extras.severity ?? "info",
    archived: extras.archived ?? false,
    snoozed_until: extras.snoozedMinutes ? new Date(now + extras.snoozedMinutes * 60_000).toISOString() : null,
    created_at: at(minutesAgo),
  }));
  // A notification on no ticket (issue #157), in the real shape: `issue_id: null`, its own title, the
  // failure as the summary, no comment or project.
  notifications.push({
    id: uuid("91", 90),
    issue_id: null,
    type: "quick_create_failed",
    title: "Quick create failed",
    actor_type: "agent",
    actor_id: PEOPLE.samsHelper[1],
    actor: `agent:${nameOf("samsHelper")}`,
    summary: "The model provider refused the request: the daily token budget for this runtime is used up. It resets at midnight UTC.",
    read: false,
    severity: "attention",
    archived: false,
    snoozed_until: null,
    created_at: at(50),
  });

  return {
    workspace_id: WORKSPACE_ID,
    me: ids.me,
    // `issue pull-requests`: PRs linked to a ticket (the fake gh in scripts/fake-gh has them).
    pullRequests: Object.fromEntries(
      Object.entries(LINKED_PRS).map(([n, urls]) => [issueId(Number(n)), urls.map((url) => ({ url, number: Number(url.split("/").pop()) }))]),
    ),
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
    pins: [
      { item_type: "project", item_id: projectId(1), position: 0 },
      { item_type: "issue", item_id: issueId(3), position: 1 },
    ],
    issues,
    comments,
    runs,
    runMessages,
    activities,
    notifications,
    // Agents whose running turns can't take added messages (issue #188): runs show
    // `can_supplement: false`, so a comment can't be steered into them. Not in any CLI answer.
    noAddedMessages: [ids.docsBot],
    counter: 1000,
  };
}

function nameOf(person) {
  return { me: "Alex Rivera", sam: "Sam Okafor", priya: "Priya Nair", builder: "Builder", reviewer: "Reviewer", docsBot: "Docs Bot", samsHelper: "Sam's Helper" }[person];
}

// Agents keep an emoji avatar as "emoji:<char>"; the rest show initials.
const AVATARS = { Builder: "emoji:🛠️", Reviewer: "emoji:🔍" };

function agent(id, name, owner, permission, targets, runtime) {
  return { id, workspace_id: WORKSPACE_ID, name, description: "", owner_id: owner, permission_mode: permission, invocation_targets: targets, runtime_id: runtime, status: "idle", archived_at: null, model: "", visibility: "workspace", avatar_url: AVATARS[name] ?? null };
}
