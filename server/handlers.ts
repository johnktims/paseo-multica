import { currentUserId, inboxEvidence, rememberEnds } from "./inbox-events.ts";
import { inboxPage } from "../shared/needs-me.ts";
import { messageFiles, type RawAttachment } from "./attachments.ts";
import type { RpcInput, RpcOutput } from "@getpaseo/plugin";
import type { queuedCommentRpc, workspacesRpc, cancelRunRpc, runTranscriptRpc, ticketActivityRpc, labelsRpc, updateIssueRpc, createIssueRpc, quickCreateRpc, usableAgentsRpc, inboxActionRpc, inboxCountRpc, inboxBulkRpc, inboxBulkRowsRpc, inboxFilterOptionsRpc, inboxListRpc, searchRpc, addCommentRpc, agentsRpc, assignRpc, setStatusRpc, statusesRpc, whoamiRpc, commentsRpc, commentPageRpc, commentRepliesRpc, CommentCursor, issueRpc, issuesRpc, pinsRpc, setPinRpc, treeRpc } from "../shared/contracts.ts";
import { issueActivity, summarizeRuns, toRun, usableAgents, type InvocableAgent, type IssueActivity, type RawRun } from "./agents.ts";
import { fetchFolders, listPins, multicaApi, setProjectPin } from "./api.ts";
import { CliTimeoutError, runMultica, runMulticaText, runMulticaWithStdin } from "./cli.ts";
import { moveQueued, type QueuedCli, type RawQueuedRun, type RawThreadComment } from "./queued-comment.ts";
import { attachmentNames, COMMENT_LIMIT, COMMENT_TIMEOUT_MS, failureMessage, findEarlier, idempotencyKey, imageOnlyBody, keyUnsupported, replayed } from "./comment-add.ts";
import { findDelivery, forgetStaged, readMeta, recordDelivery, stagedPath } from "./uploads.ts";
import { copyFile, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DEFAULT_CONNECTION, withConnection } from "./connection.ts";
import { emojiAvatar, previewText } from "../shared/inbox-text.ts";
import { buildThreads } from "./comments.ts";
import { buildDetails, type RawDetailsIssue } from "./details.ts";
import { latestStep, runsNeedingSteps, toActivityEvents, toRunEntries, toTranscript, type RawActivity, type RawRunDetail, type RawRunMessage } from "./runs.ts";
import { createArgs, statusLabel, duplicateRefusal, updateArgs, assignArgs, fromSnoozed, groupInbox, inboxBulkArgs, inboxRowsArgs, inboxActionArgs, inboxListArgs, searchArgs, toCard, type RawIssue, type RawNotification, type RawSnoozed } from "./issues.ts";
import { loadRuns } from "./task-snapshot.ts";
import { currentRuns, forgetRuns, issueRows, names, touchIssues, type Names } from "./issue-store.ts";
import { buildTree, type RawFolders, type RawProject } from "./tree.ts";
import { issueTopic, TOPICS } from "./watch/diff.ts";
import { publish } from "./watch/hub.ts";

interface RawAgent extends InvocableAgent {
  runtime_id: string;
  avatar_url?: string | null;
}

interface RawComment {
  id: string;
  parent_id: string | null;
  created_at: string;
  author_type: string;
  author_id: string;
  content: string;
  attachments?: RawAttachment[] | null;
}

const RUNS_IN_ISSUE_DETAIL = 5;

// After a write through the plugin: the server's ticket copy asks Multica for what changed before
// its next answer (issue-store.ts), then the clients are told.
function announce(topics: string[]) {
  touchIssues();
  if (topics.includes(TOPICS.runs)) forgetRuns();
  publish(topics);
}


async function listAgents(): Promise<RawAgent[]> {
  return (await runMultica(["agent", "list"])) as RawAgent[];
}

// The agent list from the names cache (issue-store.ts): at most a minute old.
async function knownAgents(): Promise<RawAgent[]> {
  return (await names()).agents as unknown as RawAgent[];
}

async function knownPeople(): Promise<Map<string, string>> {
  return (await names()).people;
}

async function mentionableAgents(agentList: Promise<RawAgent[]>): Promise<{ id: string; name: string }[]> {
  const [agents, userId] = await Promise.all([agentList, currentUserId()]);
  return usableAgents(agents, userId)
    .map((agent) => ({ id: agent.id, name: agent.name }))
    .sort((a, b) => a.name.localeCompare(b.name));
}


export async function getTree(_: RpcInput<typeof treeRpc>): Promise<RpcOutput<typeof treeRpc>> {
  const [projects, folders] = await Promise.all([
    runMultica(["project", "list"]) as Promise<RawProject[]>,
    fetchFolders().then(
      (raw): [RawFolders, null] => [raw, null],
      (error: Error): [null, string] => [null, error.message],
    ),
  ]);
  const [raw, error] = folders;
  return buildTree(projects, raw, error);
}

// Active run per ticket, from the watcher's latest poll or GET /api/agent-task-snapshot
// (issue-store.ts). Never per ticket. A failure only costs the pulse.
async function loadActivity(): Promise<Map<string, IssueActivity>> {
  try {
    const [runs, known] = await Promise.all([currentRuns(), names()]);
    return issueActivity(runs, known.people, known.emojis);
  } catch {
    return new Map();
  }
}

// From the server's copy of the workspace's tickets (issue-store.ts): no `multica` process per read.
export async function getIssues({ projectIds, fresh }: RpcInput<typeof issuesRpc>): Promise<RpcOutput<typeof issuesRpc>> {
  const [rows, known, runs] = await Promise.all([
    issueRows({ fresh }),
    names(),
    // A failure only costs the pulse, not the board.
    currentRuns().catch(() => [] as RawRun[]),
  ]);
  const active = issueActivity(runs, known.people, known.emojis);
  const wanted = projectIds === null ? null : new Set(projectIds);
  return rows.filter((issue) => !wanted || (issue.project_id !== null && wanted.has(issue.project_id))).map((issue) => toCard(issue, known.people, active.get(issue.id), known.projects, known.emojis, known.statuses));
}

export async function getIssue({ id }: RpcInput<typeof issueRpc>): Promise<RpcOutput<typeof issueRpc>> {
  const agentList = knownAgents();
  const issueRequest = runMultica(["issue", "get", id]) as Promise<RawIssue & RawDetailsIssue & { parent_issue_id: string | null }>;
  const optional = <T,>(request: Promise<T>, fallback: T) => request.catch(() => fallback);
  const [issue, runs, { people, statuses }, agents, children, propertyDefinitions, parent, project] = await Promise.all([
    issueRequest,
    runMultica(["issue", "runs", id]) as Promise<RawRun[] | null>,
    names(),
    mentionableAgents(agentList),
    optional(runMultica(["issue", "children", id]) as Promise<{ total?: number }>, { total: 0 }),
    optional(runMultica(["property", "list"]) as Promise<{ id: string; name: string }[]>, []),
    issueRequest.then((raw) =>
      raw.parent_issue_id ? optional(runMultica(["issue", "get", raw.parent_issue_id]) as Promise<RawIssue | null>, null) : null,
    ),
    issueRequest.then((raw) =>
      raw.project_id ? optional(runMultica(["project", "get", raw.project_id]) as Promise<{ title: string } | null>, null) : null,
    ),
  ]);
  const issueNames = new Map([[issue.id, { identifier: issue.identifier, title: issue.title }]]);
  const recentRuns = [...(runs ?? [])]
    .sort((a, b) => b.created_at.localeCompare(a.created_at))
    .slice(0, RUNS_IN_ISSUE_DETAIL)
    .map((run) => toRun(run, people.get(run.agent_id ?? "") ?? "Unknown agent", issueNames));
  return {
    ...toCard(issue, people, issueActivity(runs ?? [], people).get(issue.id), undefined, undefined, statuses),
    description: issue.description ?? "",
    runs: recentRuns,
    agents,
    details: buildDetails(issue, {
      people,
      projectTitle: project?.title ?? null,
      parent: parent ? { id: parent.id, identifier: parent.identifier, title: parent.title } : null,
      subIssues: children.total ?? 0,
      propertyNames: new Map((propertyDefinitions ?? []).map((definition) => [definition.id, definition.name])),
    }),
  };
}

// Every chat's title by id, archived ones too; best effort (a chat turn then reads "Chat with …").
async function chatTitles(): Promise<Map<string, string>> {
  try {
    const sessions = (await multicaApi("GET", "/api/chat/sessions?status=all")) as { id: string; title?: string | null }[] | null;
    return new Map((sessions ?? []).flatMap((session) => (session.title?.trim() ? [[session.id, session.title.trim()] as const] : [])));
  } catch {
    return new Map();
  }
}

export async function getAgents(_: RpcInput<typeof agentsRpc>): Promise<RpcOutput<typeof agentsRpc>> {
  const agentList = listAgents();
  const [agents, runtimes, issues, { runs: allRuns }] = await Promise.all([
    agentList,
    runMultica(["runtime", "list"]) as Promise<{ id: string; status: string }[]>,
    issueRows(),
    // One snapshot call for every agent's runs, or `agent tasks` per agent if that route fails.
    loadRuns((path) => multicaApi("GET", path), runMultica, () => agentList),
  ]);
  const onlineRuntimes = new Set(runtimes.filter((r) => r.status === "online").map((r) => r.id));
  const issueNames = new Map(issues.map((issue) => [issue.id, { identifier: issue.identifier, title: issue.title }]));
  const summaries = agents.map((agent) => ({ agent, ...summarizeRuns(allRuns.filter((run) => run.agent_id === agent.id)) }));
  // Chat turns are named by their chat (issue #157): its title, looked up only when one is shown.
  const shown = summaries.flatMap(({ working, activeRuns, lastRun }) => (working ? activeRuns : lastRun ? [lastRun] : []));
  const chats = shown.some((run) => run.chat_session_id) ? await chatTitles() : new Map<string, string>();
  return summaries.map(({ agent, working, activeRuns, lastRun }) => ({
    id: agent.id,
    name: agent.name,
    runtimeOnline: onlineRuntimes.has(agent.runtime_id),
    working,
    activeRuns: activeRuns.map((run) => toRun(run, agent.name, issueNames, chats)),
    lastRun: lastRun ? toRun(lastRun, agent.name, issueNames, chats) : null,
  }));
}

const THREAD_PAGE_SIZE = 12;
const REPLY_PAGE_SIZE = 16;

interface CommentRoot extends RawComment {
  last_activity_at?: string;
  reply_count: number;
  content_truncated?: boolean;
}

function commentView(raw: RawComment, people: Map<string, string>, me: string | null) {
  return {
    id: raw.id,
    authorName: people.get(raw.author_id) ?? (raw.author_type === "agent" ? "Agent" : "Member"),
    authorIsAgent: raw.author_type === "agent",
    content: raw.content,
    ...messageFiles(raw.attachments, raw.content ?? ""),
    createdAt: raw.created_at,
    mine: raw.author_type === "member" && raw.author_id === me,
    attachments: raw.attachments?.length ?? 0,
  };
}

function commentContext(issueId: string) {
  const people = knownPeople();
  return Promise.all([
    mentionableAgents(knownAgents()),
    people,
    runMultica(["issue", "runs", issueId, "--active"]) as Promise<RawRun[] | null>,
    currentUserId().catch(() => null),
  ]).then(([agents, names, activeRuns, me]) => ({
    agents,
    workingAgents: [...new Set((activeRuns ?? []).map((run) => names.get(run.agent_id ?? "") ?? "Agent"))],
    toComment: (raw: RawComment) => commentView(raw, names, me),
  }));
}

export async function getComments({ issueId }: RpcInput<typeof commentsRpc>): Promise<RpcOutput<typeof commentsRpc>> {
  const [{ toComment, ...context }, comments] = await Promise.all([
    commentContext(issueId),
    runMultica(["issue", "comment", "list", issueId]) as Promise<RawComment[] | null>,
  ]);
  rememberEnds(comments);
  const threads = buildThreads(comments ?? []).map(({ root, replies }) => ({
    root: toComment(root),
    replies: replies.map(toComment),
  }));
  return { ...context, threads };
}

function compareCommentKeys(a: CommentCursor, b: CommentCursor): number {
  const fractionalSecond = (at: string) => (at.match(/\.(\d+)/)?.[1] ?? "").padEnd(9, "0");
  return Date.parse(a.at) - Date.parse(b.at) ||
    fractionalSecond(a.at).localeCompare(fractionalSecond(b.at)) ||
    a.id.localeCompare(b.id);
}

async function readReplies(issueId: string, rootId: string, before: CommentCursor | null) {
  const cursorArgs = before ? ["--before", before.at, "--before-id", before.id] : [];
  const output = await runMultica([
    "issue", "comment", "list", issueId, "--thread", rootId, "--tail", String(REPLY_PAGE_SIZE + 1), ...cursorArgs,
  ]);
  const rows = (output ?? []) as RawComment[];
  rememberEnds(rows);
  const replies = rows.filter((row) => row.id !== rootId)
    .sort((a, b) => compareCommentKeys({ at: a.created_at, id: a.id }, { at: b.created_at, id: b.id }));
  const shown = replies.slice(-REPLY_PAGE_SIZE);
  const oldest = shown[0];
  return {
    root: rows.find((row) => row.id === rootId),
    replies: shown,
    next: oldest && replies.length > REPLY_PAGE_SIZE ? { at: oldest.created_at, id: oldest.id } : undefined,
  };
}

export async function getCommentReplies({ issueId, rootId, before }: RpcInput<typeof commentRepliesRpc>): Promise<RpcOutput<typeof commentRepliesRpc>> {
  const [page, people, me] = await Promise.all([readReplies(issueId, rootId, before), knownPeople(), currentUserId().catch(() => null)]);
  return { replies: page.replies.map((reply) => commentView(reply, people, me)), next: page.next };
}

export async function getCommentPage({ issueId, order, cursor }: RpcInput<typeof commentPageRpc>): Promise<RpcOutput<typeof commentPageRpc>> {
  try {
    // Multica exposes bounded reply reads, and a summary index with one row per root.
    // The index identifies the window without transferring every thread's comment bodies.
    const [index, { toComment, ...context }] = await Promise.all([
      runMultica(["issue", "comment", "list", issueId, "--roots-only", "--summary"]) as Promise<CommentRoot[] | null>,
      commentContext(issueId),
    ]);
    if (index?.some((row) => row.parent_id || !Number.isInteger(row.reply_count))) return getComments({ issueId });
    const key = (root: CommentRoot) => ({
      at: order === "latest" ? root.last_activity_at ?? root.created_at : root.created_at,
      id: root.id,
    });
    const compare = (a: CommentCursor, b: CommentCursor) =>
      (order === "latest" ? -1 : 1) * compareCommentKeys(a, b);
    const window = (index ?? []).filter((row) => !cursor || compare(key(row), cursor) > 0)
      .sort((a, b) => compare(key(a), key(b))).slice(0, THREAD_PAGE_SIZE + 1);
    const roots = window.slice(0, THREAD_PAGE_SIZE);
    const threads = await Promise.all(roots.map(async (summary) => {
      if (summary.reply_count === 0 && !summary.content_truncated) {
        rememberEnds([summary]);
        return { root: toComment(summary), replies: [] };
      }
      const page = await readReplies(issueId, summary.id, null);
      if (!page.root) return null; // Removed after the index was read.
      return { root: toComment(page.root), replies: page.replies.map(toComment), olderReplies: page.next };
    }));
    return { ...context, threads: threads.filter((thread) => thread !== null), next: window.length > THREAD_PAGE_SIZE ? key(roots.at(-1)!) : undefined };
  } catch (error) {
    if (error instanceof Error && /unknown flag: --(?:roots-only|summary|tail)\b/.test(error.message)) return getComments({ issueId });
    throw error;
  }
}

// Whether this CLI takes --idempotency-key; learnt from the first refusal.
let keysUnsupported = false;

export async function addComment({ issueId, content, parentId, clientId, retry, since, files }: RpcInput<typeof addCommentRpc>): Promise<RpcOutput<typeof addCommentRpc>> {
  // An entry with images that already went through (its answer lost): the same comment, before
  // anything reads the staged copies the first attempt removed.
  const done = await findDelivery("comment", clientId);
  if (done) return { id: done, replayed: true };
  const staged = files?.length ? await Promise.all(files.map((id) => readMeta(id))) : [];
  if (!content.trim() && !staged.length) throw new Error("A comment needs some text.");
  if (content.length > COMMENT_LIMIT) throw new Error(`A comment holds at most ${COMMENT_LIMIT.toLocaleString("en-US")} characters; this one has ${content.length.toLocaleString("en-US")}.`);
  // Images (SWE-1658): copied under unique names into a folder of their own, which the CLI runs
  // in, so `--attachment ./name` reads them; the idempotency key covers the uploads too (the CLI
  // asks whether the key was used before uploading anything).
  const names = attachmentNames(staged.map((file) => file.name));
  const folder = staged.length ? await mkdtemp(join(tmpdir(), "multica-attach-")) : null;
  const text = content.trim() ? content : imageOnlyBody(names.map((name) => ({ name, url: `./${name}` })));
  const args = ["issue", "comment", "add", issueId, "--content-stdin", ...names.flatMap((name) => ["--attachment", `./${name}`])];
  if (parentId) args.push("--parent", parentId);
  const post = async (key: string | null) => {
    try {
      const { output, stderr } = await runMulticaWithStdin(key ? [...args, "--idempotency-key", key] : args, text, { timeoutMs: COMMENT_TIMEOUT_MS + staged.length * 10_000, ...(folder ? { cwd: folder } : {}) });
      return { id: (output as { id: string }).id, replayed: replayed(stderr) };
    } catch (error) {
      throw new Error(failureMessage(error as Error, error instanceof CliTimeoutError));
    }
  };
  let result: { id: string; replayed: boolean };
  try {
    if (folder) await Promise.all(staged.map((file, index) => copyFile(stagedPath(file.id), join(folder, names[index]!))));
    if (clientId && !keysUnsupported) {
      try {
        result = await post(idempotencyKey(clientId));
      } catch (error) {
        if (!keyUnsupported((error as Error).message)) throw error;
        keysUnsupported = true;
        result = await postUnkeyed();
      }
    } else result = await postUnkeyed();
  } finally {
    if (folder) await rm(folder, { recursive: true, force: true }).catch(() => {});
  }
  if (staged.length) {
    await recordDelivery("comment", clientId, result.id);
    await forgetStaged(staged.map((file) => file.id)).catch(() => {});
  }
  announce([issueTopic(issueId)]);
  return result;

  // Without a key, a retry first looks for what an earlier attempt may have posted.
  async function postUnkeyed() {
    if (retry) {
      const [userId, comments] = await Promise.all([currentUserId(), runMultica(["issue", "comment", "list", issueId]) as Promise<RawComment[] | null>]);
      const earlier = findEarlier(comments ?? [], { userId, parentId: parentId ?? null, content: text, since });
      if (earlier) return { id: earlier.id, replayed: true };
    }
    return post(null);
  }
}

// The up arrow, Edit and Cancel on a comment waiting behind a run (issue #188; server/queued-comment.ts).
// One move per comment at a time: a double tap, or a second device, gets the first one's answer.
const moving = new Map<string, Promise<RpcOutput<typeof queuedCommentRpc>>>();

const queuedCli: QueuedCli = {
  runs: async (issueId) => ((await runMultica(["issue", "runs", issueId])) as RawQueuedRun[] | null) ?? [],
  comments: async (issueId, threadId) => ((await runMultica(["issue", "comment", "list", issueId, ...(threadId ? ["--thread", threadId] : []), "--full"])) as RawThreadComment[] | null) ?? [],
  me: () => currentUserId(),
  cancel: async (issueId, runId) => (await runMultica(["issue", "cancel-task", runId, "--issue", issueId])) as RawQueuedRun,
  rerun: (issueId, runId) => runMultica(["issue", "rerun-task", runId, "--issue", issueId]),
  post: (issueId, content, parentId, steerRunId, key) =>
    runMulticaWithStdin(["issue", "comment", "add", issueId, "--content-stdin", "--steer", steerRunId, ...(parentId ? ["--parent", parentId] : []), "--idempotency-key", key], content, { timeoutMs: COMMENT_TIMEOUT_MS }),
  remove: (commentId) => runMulticaText(["issue", "comment", "delete", commentId]),
  agentName: async (agentId) => (await knownPeople()).get(agentId) ?? "The agent",
};

export function moveQueuedComment(input: RpcInput<typeof queuedCommentRpc>): Promise<RpcOutput<typeof queuedCommentRpc>> {
  const key = `${input.issueId}:${input.commentId}`;
  const running = moving.get(key);
  if (running) return running;
  const move = moveQueued(queuedCli, input).finally(() => {
    moving.delete(key);
    announce([TOPICS.runs, issueTopic(input.issueId)]);
  });
  moving.set(key, move);
  return move;
}

// Pinned issues need their key and title: one `issue get` each (pins are few). A pinned issue that
// is gone is left out.
async function loadPins(): Promise<RpcOutput<typeof pinsRpc>> {
  const { projectIds, issueIds } = await listPins();
  const issues = await Promise.all(
    issueIds.map((id) =>
      (runMultica(["issue", "get", id]) as Promise<RawIssue>).then(
        (issue) => ({ id: issue.id, identifier: issue.identifier, title: issue.title }),
        () => null,
      ),
    ),
  );
  return { projectIds, issues: issues.filter((issue) => issue !== null) };
}

export function getPins(_: RpcInput<typeof pinsRpc>): Promise<RpcOutput<typeof pinsRpc>> {
  return loadPins();
}

export async function setPin({ projectId, pinned }: RpcInput<typeof setPinRpc>): Promise<RpcOutput<typeof setPinRpc>> {
  await setProjectPin(projectId, pinned);
  return loadPins();
}

export async function assignIssue({ issueId, agentId }: RpcInput<typeof assignRpc>): Promise<RpcOutput<typeof assignRpc>> {
  await runMultica(assignArgs(issueId, agentId));
  announce([TOPICS.issues, issueTopic(issueId)]);
  const [issue, people] = await Promise.all([runMultica(["issue", "get", issueId]) as Promise<RawIssue>, knownPeople()]);
  return { assigneeName: toCard(issue, people).assigneeName };
}

export async function whoami(_: RpcInput<typeof whoamiRpc>): Promise<RpcOutput<typeof whoamiRpc>> {
  const [userId, agents] = await Promise.all([currentUserId(), knownAgents()]);
  return { userId, agentIds: agents.filter((agent) => agent.owner_id === userId).map((agent) => agent.id) };
}

interface WorkflowSteps {
  steps: { status_key: string }[];
}

async function workflowStatusKeys(projectId: string | null): Promise<Set<string>> {
  const workflow = projectId
    ? ((await runMultica(["project", "workflow", "get", projectId])) as { workflow: WorkflowSteps }).workflow
    : ((await runMultica(["workflow", "get", "default"])) as WorkflowSteps);
  return new Set(workflow.steps.map((step) => step.status_key));
}

export async function listStatuses({ projectId }: RpcInput<typeof statusesRpc>): Promise<RpcOutput<typeof statusesRpc>> {
  const [catalog, allowed] = await Promise.all([
    runMultica(["issue-status", "list"]) as Promise<{ key: string; name: string; category: string; position: number; archived_at: string | null }[]>,
    workflowStatusKeys(projectId),
  ]);
  return catalog
    .filter((status) => !status.archived_at && allowed.has(status.key))
    .map(({ key, name, category, position }) => ({ key, name, category, position }));
}

export async function setStatus({ issueId, status }: RpcInput<typeof setStatusRpc>): Promise<RpcOutput<typeof setStatusRpc>> {
  await runMultica(["issue", "status", issueId, status]);
  announce([TOPICS.issues, issueTopic(issueId)]);
  return { ok: true };
}

interface RawSearchHit extends RawIssue {
  number?: number;
  match_source?: string;
  matched_comment_snippet?: string | null;
  matched_description_snippet?: string | null;
}

export async function searchIssues({ query, includeClosed, limit }: RpcInput<typeof searchRpc>): Promise<RpcOutput<typeof searchRpc>> {
  const [result, known] = await Promise.all([
    runMultica(searchArgs(query.trim(), { includeClosed, limit })) as Promise<{ issues: RawSearchHit[] } | null>,
    // Looked up once a minute per connection (issue-store.ts), not per keystroke.
    names().catch((): Names => ({ agents: [], people: new Map(), emojis: new Map(), projects: new Map() })),
  ]);
  return (result?.issues ?? []).map((issue) => {
    const card = toCard(issue, known.people, null, known.projects, known.emojis, known.statuses);
    const snippet = issue.match_source === "comment" ? issue.matched_comment_snippet : issue.match_source === "description" ? issue.matched_description_snippet : null;
    return {
      id: issue.id,
      identifier: issue.identifier,
      title: issue.title,
      statusCategory: card.statusCategory,
      statusName: card.statusName,
      matchSource: issue.match_source ?? null,
      ...(typeof issue.number === "number" ? { number: issue.number } : {}),
      snippet: snippet?.trim() || null,
      priority: issue.priority,
      projectId: issue.project_id,
      projectName: card.projectName ?? null,
      assigneeName: card.assigneeName,
      assigneeEmoji: card.assigneeEmoji ?? null,
      updatedAt: issue.last_activity_at ?? issue.updated_at ?? null,
    };
  });
}

const INBOX_LIST_LIMIT = 60;

interface TicketFacts {
  title: string;
  status: { name: string; category: string };
  projectId: string | null;
  issue: RawIssue;
}

// Titles and statuses for the tickets in view, from the server's ticket copy (issue-store.ts); only
// tickets it doesn't have (gone from the list since) fall back to `issue get`.
async function loadTicketFacts(issueIds: string[]): Promise<Map<string, TicketFacts>> {
  const facts = new Map<string, TicketFacts>();
  const statuses = (await names().catch(() => null))?.statuses;
  const note = (issue: RawIssue) => facts.set(issue.id, { title: issue.title, status: { name: statusLabel(issue, statuses), category: issue.status_category }, projectId: issue.project_id ?? null, issue });
  const wanted = new Set(issueIds);
  for (const issue of await issueRows()) if (wanted.has(issue.id)) note(issue);
  const missing = issueIds.filter((id) => !facts.has(id));
  const fetched = await Promise.all(missing.map((id) => (runMultica(["issue", "get", id]) as Promise<RawIssue>).catch(() => null)));
  for (const issue of fetched) if (issue) note(issue);
  return facts;
}

export async function getInboxList({ filter }: RpcInput<typeof inboxListRpc>): Promise<RpcOutput<typeof inboxListRpc>> {
  // Agents' avatars and project names, looked up once a minute per connection (issue-store.ts).
  const known = names().catch((): Names => ({ agents: [], people: new Map(), emojis: new Map(), projects: new Map() }));
  // The Working mark only matters on the Inbox tab.
  const [rawNotifications, { agents, projects, people }, activity] = await Promise.all([
    runMultica(inboxListArgs(filter)) as Promise<(RawNotification & RawSnoozed)[] | null>,
    known,
    filter === "inbox" ? loadActivity() : Promise.resolve(new Map<string, IssueActivity>()),
  ]);
  const raw = rawNotifications ?? [];
  const grouped = groupInbox(filter === "snoozed" ? fromSnoozed(raw) : raw);
  const entries = filter === "inbox" ? inboxPage(grouped, INBOX_LIST_LIMIT) : grouped.slice(0, INBOX_LIST_LIMIT);
  const snoozedUntil = new Map(filter === "snoozed" ? raw.flatMap((row) => (row.issue_id && row.snoozed_until ? [[row.issue_id, row.snoozed_until] as const] : [])) : []);
  const avatars = new Map(agents.map((agent) => [agent.id, emojiAvatar(agent.avatar_url)]));
  const [facts, evidence, me] = await Promise.all([
    loadTicketFacts(entries.flatMap((entry) => (entry.ticketless ? [] : [entry.issueId]))),
    filter === "inbox" ? inboxEvidence(entries, raw, avatars) : null,
    filter === "inbox" ? currentUserId().catch(() => null) : null,
  ]);
  const actorOf = (entry: (typeof entries)[number]) => ({ name: entry.actorName, kind: entry.actorKind, emoji: entry.actorKind === "agent" && entry.actorId ? (avatars.get(entry.actorId) ?? null) : null, id: entry.actorId });
  return entries.flatMap((entry): RpcOutput<typeof inboxListRpc> => {
    // A notification on no ticket (issue #157): its own title and text, and none of a ticket's fields.
    if (entry.ticketless) {
      return [
        {
          issueId: entry.issueId,
          identifier: "",
          title: entry.ticketless.title,
          notificationId: entry.notificationId,
          commentId: null,
          at: entry.at,
          read: entry.read,
          kind: entry.kind,
          preview: previewText(entry.kind, entry.summary),
          ...evidence?.(entry.issueId),
          actor: actorOf(entry),
          status: null,
          project: null,
          labels: [],
          assignee: null,
          priority: "none",
          dueDate: null,
          activity: null,
        },
      ];
    }
    const ticket = facts.get(entry.issueId);
    if (!ticket) return [];
    const projectId = entry.projectId ?? ticket.projectId;
    const projectName = projectId ? projects.get(projectId)?.title : undefined;
    return [
      {
        issueId: entry.issueId,
        identifier: entry.identifier,
        title: ticket.title,
        notificationId: entry.notificationId,
        commentId: entry.commentId,
        at: entry.at,
        read: entry.read,
        kind: entry.kind,
        preview: previewText(entry.kind, entry.summary),
        ...evidence?.(entry.issueId),
        ...(me ? { assignedToMe: ticket.issue.assignee_type !== "agent" && ticket.issue.assignee_id === me } : {}),
        actor: actorOf(entry),
        status: ticket.status,
        project: projectId ? { id: projectId, name: projectName ?? "Project" } : null,
        labels: (ticket.issue.labels ?? []).map(({ name, color }) => ({ name, color })),
        assignee: ticket.issue.assignee_id ? { kind: ticket.issue.assignee_type === "agent" ? ("agent" as const) : ("member" as const), id: ticket.issue.assignee_id, name: people.get(ticket.issue.assignee_id) ?? "Someone" } : null,
        priority: ticket.issue.priority || "none",
        dueDate: ticket.issue.due_date ?? null,
        activity: activity.get(entry.issueId) ?? null,
        ...(snoozedUntil.has(entry.issueId) ? { snoozedUntil: snoozedUntil.get(entry.issueId)! } : {}),
      },
    ];
  });
}

export async function runInboxAction({ issueId, notificationId, action, until, at }: RpcInput<typeof inboxActionRpc>): Promise<RpcOutput<typeof inboxActionRpc>> {
  await runMultica(inboxActionArgs(issueId, notificationId, action, at ?? until));
  publish([TOPICS.inbox]);
  return { ok: true };
}

export async function runInboxBulk({ action }: RpcInput<typeof inboxBulkRpc>): Promise<RpcOutput<typeof inboxBulkRpc>> {
  await runMultica(inboxBulkArgs(action));
  publish([TOPICS.inbox]);
  return { ok: true };
}

// What the inbox filters can offer (issue #138), from the names kept once a minute and the label and
// status lists.
export async function getInboxFilterOptions(_: RpcInput<typeof inboxFilterOptionsRpc>): Promise<RpcOutput<typeof inboxFilterOptionsRpc>> {
  // No fallback for the lists: a catalog missing a label would let the client drop a picked label as
  // "nobody has it" and show rows that label doesn't fit. A failure leaves the catalog out instead.
  const [known, labels, statuses, me] = await Promise.all([
    names(),
    listLabels({}),
    runMultica(["issue-status", "list"]) as Promise<{ name: string; category: string; archived_at?: string | null }[] | null>,
    currentUserId().catch(() => null),
  ]);
  const people = [
    ...(known.members ?? []).map((member) => ({ kind: "member" as const, id: member.userId, name: member.name, emoji: null })),
    ...known.agents.filter((agent) => !agent.archived_at).map((agent) => ({ kind: "agent" as const, id: agent.id, name: agent.name, emoji: emojiAvatar(agent.avatar_url) })),
  ];
  return {
    labels: labels.map(({ name, color }) => ({ name, color })),
    projects: [...known.projects.values()].map((project) => ({ name: project.title })),
    statuses: (statuses ?? []).filter((status) => !status.archived_at).map(({ name, category }) => ({ name, category })),
    actors: people,
    assignees: people,
    me: me ? { kind: "member", id: me } : null,
  };
}

export async function runInboxBulkRows({ action, rows }: RpcInput<typeof inboxBulkRowsRpc>): Promise<RpcOutput<typeof inboxBulkRowsRpc>> {
  await runMultica(inboxRowsArgs(action, [...new Set(rows.map((row) => row.notificationId))]));
  publish([TOPICS.inbox]);
  return { ok: true };
}

export async function getInboxCount(_: RpcInput<typeof inboxCountRpc>): Promise<RpcOutput<typeof inboxCountRpc>> {
  // Tickets with something unread, the same unit as the Inbox tab's count. `inbox count`
  // counts notifications, so a ticket with two unread comments counted twice.
  const notifications = (await runMultica(["inbox", "list", "--unread"])) as RawNotification[] | null;
  return { unread: groupInbox(notifications ?? []).filter((entry) => !entry.read).length };
}

export function getUsableAgents(_: RpcInput<typeof usableAgentsRpc>): Promise<RpcOutput<typeof usableAgentsRpc>> {
  return mentionableAgents(knownAgents());
}

export async function quickCreate({ agentId, prompt, projectId }: RpcInput<typeof quickCreateRpc>): Promise<RpcOutput<typeof quickCreateRpc>> {
  await multicaApi("POST", "/api/issues/quick-create", { agent_id: agentId, prompt, ...(projectId ? { project_id: projectId } : {}) });
  announce([TOPICS.issues]);
  return { ok: true };
}

export async function createIssue({ title, description, projectId, status, assigneeId, priority }: RpcInput<typeof createIssueRpc>): Promise<RpcOutput<typeof createIssueRpc>> {
  const args = createArgs({ title, projectId, status, assigneeId, priority });
  let issue: { id: string; identifier: string };
  try {
    issue = (description.trim() ? (await runMulticaWithStdin([...args, "--description-stdin"], description)).output : await runMultica(args)) as { id: string; identifier: string };
  } catch (error) {
    throw new Error(duplicateRefusal((error as Error).message) ?? (error as Error).message);
  }
  announce([TOPICS.issues]);
  return { id: issue.id, identifier: issue.identifier };
}

export async function updateIssue({ issueId, change }: RpcInput<typeof updateIssueRpc>): Promise<RpcOutput<typeof updateIssueRpc>> {
  if (change.kind === "description") await runMulticaWithStdin(updateArgs(issueId, change), change.value);
  else await runMultica(updateArgs(issueId, change));
  announce([TOPICS.issues, issueTopic(issueId)]);
  return { ok: true };
}

export async function listLabels(_: RpcInput<typeof labelsRpc>): Promise<RpcOutput<typeof labelsRpc>> {
  const labels = (await runMultica(["label", "list"])) as { id: string; name: string; color: string }[];
  return labels.map(({ id, name, color }) => ({ id, name, color })).sort((a, b) => a.name.localeCompare(b.name));
}

// Ticket page: events, runs (with the live step of work in flight) and sub-issues, in one call.
export async function getTicketActivity({ issueId }: RpcInput<typeof ticketActivityRpc>): Promise<RpcOutput<typeof ticketActivityRpc>> {
  const optional = <T,>(request: Promise<T>, fallback: T) => request.catch(() => fallback);
  const [activities, runs, people, statuses, children] = await Promise.all([
    optional(runMultica(["issue", "timeline", issueId, "--activity-only"]) as Promise<RawActivity[] | null>, []),
    runMultica(["issue", "runs", issueId]) as Promise<RawRunDetail[] | null>,
    knownPeople(),
    optional(runMultica(["issue-status", "list"]) as Promise<{ key: string; name: string; category: string }[]>, []),
    optional(runMultica(["issue", "children", issueId]) as Promise<RawChildren | null>, null),
  ]);
  const steps = new Map(
    await Promise.all(
      runsNeedingSteps(runs ?? []).map(async (run): Promise<[string, string | null]> => {
        const messages = await optional(runMultica(["issue", "run-messages", run.id]) as Promise<RawRunMessage[] | null>, null);
        return [run.id, latestStep(messages ?? [])];
      }),
    ),
  );
  const statusNames = new Map((statuses ?? []).map((status) => [status.key, status.name]));
  const childIssues = [...(children?.stages ?? []).flatMap((stage) => stage.issues ?? []), ...(children?.unstaged ?? [])];
  return {
    events: toActivityEvents(activities ?? [], people, statusNames),
    runs: toRunEntries(runs ?? [], people, steps),
    children: childIssues.map((child) => ({
      id: child.id,
      identifier: child.identifier,
      title: child.title,
      statusCategory: child.status_category,
      statusName: statusLabel(child, statusNames),
    })),
  };
}

interface RawChildren {
  stages?: { issues?: RawIssue[] | null }[] | null;
  unstaged?: RawIssue[] | null;
}

export async function getRunTranscript({ issueId, runId }: RpcInput<typeof runTranscriptRpc>): Promise<RpcOutput<typeof runTranscriptRpc>> {
  const messages = (await runMultica(["issue", "run-messages", runId, "--issue", issueId])) as RawRunMessage[] | null;
  return toTranscript(messages ?? []);
}

export async function cancelRun({ issueId, runId }: RpcInput<typeof cancelRunRpc>): Promise<RpcOutput<typeof cancelRunRpc>> {
  await runMultica(["issue", "cancel-task", runId, "--issue", issueId]);
  announce([TOPICS.runs, issueTopic(issueId)]);
  return { ok: true };
}

// The workspaces a profile can open (the default login when null), for the connection settings.
export async function listWorkspaces({ profile }: RpcInput<typeof workspacesRpc>): Promise<RpcOutput<typeof workspacesRpc>> {
  const workspaces = (await withConnection({ ...DEFAULT_CONNECTION, profile }, () => runMultica(["workspace", "list"]))) as { id: string; name: string }[];
  return workspaces.map(({ id, name }) => ({ id, name }));
}
