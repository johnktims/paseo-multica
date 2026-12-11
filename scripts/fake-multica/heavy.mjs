// FAKE_MULTICA_HEAVY=1 (performance round 3): the worst cases a workspace reaches, all invented, on top
// of the fixtures (and FAKE_MULTICA_SCALE's tickets), for scripts/perf.mjs:
//
// - a ticket with a long thread ("Long thread: roll out payment retries"): 240 comments (160 threads,
//   the rest replies) with long Markdown, code blocks and many link chips, 40 finished runs with
//   transcripts and a few dozen field changes;
// - 56 more agents, each running on an In Progress ticket of its own (60 working with the fixtures');
// - 240 more members, 150 more labels and 80 more projects, for the pickers and the filter menu;
// - 200 chats, one of them ("Long chat: the retry design") 320 messages long.
//
// What the perf script needs to find them is under state.heavy: { thread: <key>, threadId, chat: <id> }.
// Deterministic: the same fixtures give the same data.

const uuid = (kind, n) => `${kind}000000-0000-4000-8000-${String(n).padStart(12, "0")}`;

export function heavyEnabled(env = process.env) {
  return env.FAKE_MULTICA_HEAVY === "1";
}

const FIRST = ["Ada", "Bo", "Cy", "Dee", "Eli", "Fay", "Gus", "Hal", "Ivy", "Jo", "Kai", "Lu", "Mo", "Nia", "Oz", "Pia", "Quin", "Ray", "Sol", "Tia", "Uma", "Vic", "Wes", "Xan"];
const LAST = ["Abara", "Brink", "Castell", "Dunmore", "Ekwe", "Fennick", "Gaudet", "Holm", "Ibarra", "Jessup"];
const AREAS = ["api", "billing", "cache", "docs", "edge", "flags", "growth", "infra", "jobs", "kiosk", "ledger", "mail", "notify", "ops", "perf"];
const KINDS = ["bug", "chore", "spike", "debt", "ux"];
const PROJECT_WORDS = ["Atlas", "Beacon", "Compass", "Delta", "Ember", "Fjord", "Garnet", "Harbor", "Iris", "Juniper"];
const PROJECT_TAILS = ["migration", "rewrite", "pilot", "cleanup", "launch", "audit", "refresh", "rollout"];

// A comment's body, n-th of the thread: paragraphs, lists, code, keys, PR links and ticket URLs.
function commentBody(n, keyOf) {
  const parts = [];
  parts.push(`Update ${n}: the retry rollout is at stage ${1 + (n % 7)} of 7. ${n % 3 === 0 ? `Related to ${keyOf(2 + (n % 20))} and ${keyOf(3 + (n % 17))}.` : "Nothing blocking on our side."}`);
  if (n % 2 === 0) {
    parts.push("What changed since the last update:\n\n- the retry only covers gateway timeouts\n- declines are shown at once\n- the banner copy reads the same on every screen\n- dashboards track the retry rate per region");
  }
  if (n % 4 === 1) {
    const lines = Array.from({ length: 12 + (n % 14) }, (_, i) => `  const attempt${i} = await chargeCard({ ...request, attempt: ${i}, idempotencyKey: request.key });`);
    parts.push(`Here is the loop as it stands:\n\n\`\`\`ts\nexport async function charge(request: ChargeRequest) {\n${lines.join("\n")}\n  return attempt0;\n}\n\`\`\``);
  }
  if (n % 5 === 2) parts.push(`See https://github.com/lumen-demo/checkout-web/pull/101 and lumen-demo/status-page#7, and https://app.multica.test/lumen/issues/${keyOf(9)} for the earlier discussion.`);
  if (n % 6 === 3) parts.push(`> Quoting the last review: keep the old behaviour behind a flag until the next release, and measure before and after.\n\nAgreed; numbers are in checkout-web#101.`);
  if (n % 9 === 4) parts.push("A longer note on the backoff: the first retry waits 250 ms, the second 500 ms and the third 1 s, capped at 2 s in all. ".repeat(6).trim());
  return parts.join("\n\n");
}

export function addHeavy(state, now = Date.now(), prefix = "LUM") {
  const at = (minutesAgo) => new Date(now - minutesAgo * 60_000).toISOString();
  // Multica sends status_name empty for a built-in status (issue #153).
  const statusName = new Map(state.statuses.map((status) => [status.key, status.is_system ? "" : status.name]));
  const keyOf = (number) => `${prefix}-${number}`;

  // People, labels, projects.
  for (let i = 0; i < 240; i++) {
    const name = `${FIRST[i % FIRST.length]} ${LAST[Math.floor(i / FIRST.length) % LAST.length]}${i >= FIRST.length * LAST.length ? ` ${i}` : ""}`;
    state.members.push({ id: uuid("a4", i + 1), user_id: uuid("a3", i + 1), name, email: `member${i + 1}@example.com`, role: "member" });
  }
  for (let i = 0; i < 150; i++) {
    state.labels.push({ id: uuid("f2", i + 1), name: `${AREAS[i % AREAS.length]}-${KINDS[Math.floor(i / AREAS.length) % KINDS.length]}${i >= AREAS.length * KINDS.length ? `-${i}` : ""}`, color: ["#6b7280", "#ef4444", "#3b82f6", "#22c55e", "#f59e0b"][i % 5] });
  }
  for (let i = 0; i < 80; i++) {
    state.projects.push({ id: uuid("d3", i + 1), workspace_id: state.workspace_id, title: `${PROJECT_WORDS[i % PROJECT_WORDS.length]} ${PROJECT_TAILS[Math.floor(i / PROJECT_WORDS.length) % PROJECT_TAILS.length]}`, description: "", icon: "", status: "in_progress", priority: "none", issue_count: 0, done_count: 0, last_activity_at: at(1000 + i), created_at: at(400000), updated_at: at(1000 + i), archived_at: null });
  }

  const newIssue = (number, fields) => ({
    id: uuid("e3", number),
    workspace_id: state.workspace_id,
    number,
    identifier: keyOf(number),
    description: "",
    status: "in_progress",
    status_name: statusName.get("in_progress"),
    status_category: "in_progress",
    priority: "medium",
    assignee_id: null,
    assignee_type: null,
    creator_id: state.me,
    creator_type: "member",
    project_id: state.projects[0]?.id ?? null,
    parent_issue_id: null,
    labels: [],
    blocked_by: [],
    due_date: null,
    start_date: null,
    stage: null,
    properties: {},
    metadata: {},
    position: number,
    revision: 1,
    created_at: at(20_000),
    updated_at: at(1),
    last_activity_at: at(1),
    ...fields,
  });
  let number = state.issues.reduce((most, issue) => Math.max(most, issue.number), 0);
  const runtime = state.runtimes[0]?.id ?? null;

  // The long thread.
  const builder = state.agents[0];
  const reviewer = state.agents[1] ?? builder;
  const thread = newIssue(++number, {
    title: "Long thread: roll out payment retries",
    description: commentBody(1, keyOf) + "\n\n" + commentBody(2, keyOf),
    priority: "high",
    // A person's ticket: a comment on it queues no agent run.
    assignee_id: state.members[1]?.user_id ?? state.me,
    assignee_type: "member",
    labels: state.labels.slice(0, 3),
  });
  state.issues.push(thread);
  state.pullRequests[thread.id] = [{ url: "https://github.com/lumen-demo/checkout-web/pull/103", number: 103 }, { url: "https://github.com/lumen-demo/checkout-web/pull/102", number: 102 }];
  const members = state.members.slice(0, 3);
  let commentN = 0;
  let minutes = 20_000;
  const roots = [];
  for (let i = 0; i < 240; i++) {
    minutes -= 80;
    const reply = i % 3 === 2 && roots.length > 0;
    const [authorType, authorId] = i % 2 === 0 ? ["member", members[i % members.length].user_id] : ["agent", (i % 4 === 1 ? builder : reviewer).id];
    const id = uuid("73", ++commentN);
    state.comments.push({ id, issue_id: thread.id, parent_id: reply ? roots[roots.length - 1 - (i % Math.min(roots.length, 5))] : null, author_type: authorType, author_id: authorId, content: commentBody(i + 3, keyOf), type: "comment", attachments: [], reactions: [], created_at: at(minutes), updated_at: at(minutes) });
    if (!reply) roots.push(id);
  }
  let runN = 0;
  let messageN = 0;
  state.runMessages ??= [];
  for (let i = 0; i < 40; i++) {
    const started = 20_000 - i * 480 - 30;
    const run = {
      id: uuid("83", ++runN),
      agent_id: (i % 2 ? reviewer : builder).id,
      issue_id: thread.id,
      status: i % 7 === 3 ? "failed" : "completed",
      kind: "issue",
      attribution: { source: "direct_human", precise: true, evidence: { kind: "comment" }, initiator: { id: state.me, name: state.profile?.name ?? "Member" } },
      usage: [{ provider: "claude", model: "invented-model", input_tokens: 12_000 + i, output_tokens: 900 + i, cache_read_tokens: 0, cache_write_tokens: 0 }],
      created_at: at(started + 1),
      started_at: at(started),
      completed_at: at(started - 12),
      runtime_id: runtime,
      work_dir: null,
    };
    state.runs.push(run);
    for (let m = 0; m < 16; m++) {
      const base = { task_id: run.id, issue_id: thread.id, seq: m + 1, created_at: at(started - m * 0.5) };
      messageN += 1;
      if (m % 3 === 0) state.runMessages.push({ ...base, type: "text", content: `Step ${m / 3 + 1}: reading the retry module and its tests before changing anything.` });
      else if (m % 3 === 1) state.runMessages.push({ ...base, type: "tool_use", tool: "Bash", call_id: `heavy-${messageN}`, input: { command: `npm test -- services/checkout --grep retry-${m}` } });
      else state.runMessages.push({ ...base, type: "tool_result", tool: "Bash", call_id: `heavy-${messageN - 1}`, output: `Tests: ${40 + m} passed, ${40 + m} total\n`.repeat(4) });
    }
  }
  state.activities ??= [];
  for (let i = 0; i < 30; i++) {
    const [from, to] = i % 2 ? ["in_review", "in_progress"] : ["in_progress", "in_review"];
    state.activities.push({ id: uuid("62", i + 1), issue_id: thread.id, type: "activity", action: "status_changed", actor_type: "member", actor_id: state.me, details: { from, to }, created_at: at(20_000 - i * 600 - 10) });
  }

  // Agents at work: 56 more, each running on a ticket of its own.
  const template = state.agents[0];
  for (let i = 0; i < 56; i++) {
    const agentId = uuid("b2", i + 1);
    state.agents.push({ ...template, id: agentId, name: `Worker ${String(i + 1).padStart(2, "0")}`, owner_id: state.me, avatar_url: null, status: "working" });
    const issue = newIssue(++number, { title: `Background job ${i + 1}: ${AREAS[i % AREAS.length]} sweep`, assignee_id: agentId, assignee_type: "agent", project_id: state.projects[i % 6]?.id ?? null, updated_at: at(5 + i), last_activity_at: at(5 + i) });
    state.issues.push(issue);
    const started = 1 + (i % 20);
    state.runs.push({ id: uuid("84", i + 1), agent_id: agentId, issue_id: issue.id, status: "running", kind: "issue", attribution: { source: "direct_human", precise: true, evidence: { kind: "issue_assignment", ref_id: issue.id }, initiator: { id: state.me, name: state.profile?.name ?? "Member" } }, usage: [], created_at: at(started + 1), started_at: at(started), completed_at: null, runtime_id: runtime, work_dir: null });
  }
  for (const project of state.projects) {
    const own = state.issues.filter((issue) => issue.project_id === project.id);
    project.issue_count = own.length;
    project.done_count = own.filter((issue) => issue.status === "done").length;
  }
  state.nextIssueNumber = Math.max(state.nextIssueNumber, number + 1);

  // Chats: 200, one of them long.
  state.chatSessions ??= [];
  state.chatMessages ??= [];
  state.chatTasks ??= [];
  let chatMessageN = 0;
  let chatTaskN = 0;
  const addChat = (n, agent, title, count, minutesAgo) => {
    const id = uuid("c6", n);
    const first = minutesAgo + count;
    state.chatSessions.push({ id, agent_id: agent.id, creator_id: state.me, title, status: "active", pinned: false, last_read_at: at(minutesAgo - 1), created_at: at(first), updated_at: at(minutesAgo) });
    for (let m = 0; m < count; m++) {
      const role = m % 2 === 0 ? "user" : "assistant";
      const taskId = role === "user" ? uuid("c8", ++chatTaskN) : uuid("c8", chatTaskN);
      const content = role === "user" ? `Question ${m / 2 + 1}: how should the retry behave when ${AREAS[m % AREAS.length]} is slow?` : `${commentBody(m, keyOf)}`;
      const message = { id: uuid("c7", ++chatMessageN), chat_session_id: id, role, content, task_id: taskId, created_at: at(first - m), failure_reason: null, elapsed_ms: role === "assistant" ? 30_000 : null, message_kind: "message" };
      state.chatMessages.push(message);
      if (role === "user") state.chatTasks.push({ id: taskId, chat_session_id: id, message_id: message.id, content, created_at: message.created_at, starts_at: message.created_at, ends_at: at(first - m - 1), status: "completed", fail: false });
    }
    return id;
  };
  const chat = addChat(1, builder, "Long chat: the retry design", 320, 2);
  for (let n = 2; n <= 200; n++) addChat(n, state.agents[n % state.agents.length], `Chat ${n} about ${AREAS[n % AREAS.length]} ${KINDS[n % KINDS.length]}`, 2 + (n % 5), 30 + n * 7);

  state.heavy = { thread: thread.identifier, threadId: thread.id, chat };
  return state;
}
