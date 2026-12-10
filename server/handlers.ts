import type { RpcInput, RpcOutput } from "@getpaseo/plugin";
import type { workspacesRpc, cancelRunRpc, runTranscriptRpc, ticketActivityRpc, labelsRpc, updateIssueRpc, createIssueRpc, quickCreateRpc, usableAgentsRpc, inboxActionRpc, inboxCountRpc, inboxBulkRpc, inboxListRpc, searchRpc, addCommentRpc, agentsRpc, assignRpc, setStatusRpc, statusesRpc, whoamiRpc, commentsRpc, issueRpc, issuesRpc, pinsRpc, setPinRpc, treeRpc } from "../shared/contracts.ts";
import { issueActivity, summarizeRuns, toRun, usableAgents, type InvocableAgent, type IssueActivity, type RawRun } from "./agents.ts";
import { fetchFolders, listPins, multicaApi, setProjectPin } from "./api.ts";
import { CliTimeoutError, runMultica, runMulticaWithStdin } from "./cli.ts";
import { COMMENT_LIMIT, COMMENT_TIMEOUT_MS, failureMessage, findEarlier, idempotencyKey, keyUnsupported, replayed } from "./comment-add.ts";
import { DEFAULT_CONNECTION, perConnection, withConnection } from "./connection.ts";
import { emojiAvatar, previewText } from "../shared/inbox-text.ts";
import { buildThreads } from "./comments.ts";
import { buildDetails, type RawDetailsIssue } from "./details.ts";
import { latestStep, runsNeedingSteps, toActivityEvents, toRunEntries, toTranscript, type RawActivity, type RawRunDetail, type RawRunMessage } from "./runs.ts";
import { projectInfo, createArgs, duplicateRefusal, updateArgs, assignArgs, fromSnoozed, groupInbox, inboxBulkArgs, inboxActionArgs, inboxListArgs, listIssues, searchArgs, toCard, type RawIssue, type RawNotification, type RawSnoozed } from "./issues.ts";
import { loadRuns } from "./task-snapshot.ts";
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
}

interface RawMember {
  id: string;
  user_id: string;
  name: string;
}

const RUNS_IN_ISSUE_DETAIL = 5;

function agentEmojis(agents: RawAgent[]): Map<string, string> {
  const emojis = new Map<string, string>();
  for (const agent of agents) {
    const emoji = emojiAvatar(agent.avatar_url);
    if (emoji) emojis.set(agent.id, emoji);
  }
  return emojis;
}

async function listAgents(): Promise<RawAgent[]> {
  return (await runMultica(["agent", "list"])) as RawAgent[];
}

// Per connection: each profile is its own user.
const myUserId = perConnection<Promise<string>>();

function currentUserId(): Promise<string> {
  let pending = myUserId.get();
  if (!pending) {
    pending = (runMultica(["user", "profile", "get"]) as Promise<{ id: string }>).then((profile) => profile.id);
    myUserId.set(pending);
    pending.catch(() => myUserId.clear());
  }
  return pending;
}

async function mentionableAgents(agentList: Promise<RawAgent[]>): Promise<{ id: string; name: string }[]> {
  const [agents, userId] = await Promise.all([agentList, currentUserId()]);
  return usableAgents(agents, userId)
    .map((agent) => ({ id: agent.id, name: agent.name }))
    .sort((a, b) => a.name.localeCompare(b.name));
}

async function loadPeople(agentList: Promise<RawAgent[]> = listAgents()): Promise<Map<string, string>> {
  const [agents, members] = await Promise.all([
    agentList,
    runMultica(["workspace", "member", "list"]) as Promise<RawMember[]>,
  ]);
  const people = new Map<string, string>();
  for (const agent of agents) people.set(agent.id, agent.name);
  for (const member of members) {
    people.set(member.id, member.name);
    people.set(member.user_id, member.name);
  }
  return people;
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

// Active run per ticket, from GET /api/agent-task-snapshot (or `agent tasks` per agent if that
// fails). Never per ticket. A failure only costs the pulse, not the board.
async function loadActivity(agentList: Promise<RawAgent[]>): Promise<Map<string, IssueActivity>> {
  try {
    const [{ runs }, agents] = await Promise.all([
      loadRuns((path) => multicaApi("GET", path), runMultica, () => agentList),
      agentList.catch(() => [] as RawAgent[]),
    ]);
    return issueActivity(runs, new Map(agents.map((agent) => [agent.id, agent.name])), agentEmojis(agents));
  } catch {
    return new Map();
  }
}

export async function getIssues({ projectIds }: RpcInput<typeof issuesRpc>): Promise<RpcOutput<typeof issuesRpc>> {
  const agentList = listAgents();
  const [people, emojis, active, projects, pages] = await Promise.all([
    loadPeople(agentList),
    agentList.then(agentEmojis, () => new Map<string, string>()),
    loadActivity(agentList),
    // One call for every card's project name and icon; a failure only costs the project chips.
    (runMultica(["project", "list"]) as Promise<RawProject[]>).then(projectInfo, () => new Map()),
    projectIds === null
      ? listIssues(runMultica, null).then((issues) => [issues])
      : Promise.all(projectIds.map((id) => listIssues(runMultica, id))),
  ]);
  return pages.flat().map((issue) => toCard(issue, people, active.get(issue.id), projects, emojis));
}

export async function getIssue({ id }: RpcInput<typeof issueRpc>): Promise<RpcOutput<typeof issueRpc>> {
  const agentList = listAgents();
  const issueRequest = runMultica(["issue", "get", id]) as Promise<RawIssue & RawDetailsIssue & { parent_issue_id: string | null }>;
  const optional = <T,>(request: Promise<T>, fallback: T) => request.catch(() => fallback);
  const [issue, runs, people, agents, children, propertyDefinitions, parent, project] = await Promise.all([
    issueRequest,
    runMultica(["issue", "runs", id]) as Promise<RawRun[] | null>,
    loadPeople(agentList),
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
    ...toCard(issue, people, issueActivity(runs ?? [], people).get(issue.id)),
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

export async function getAgents(_: RpcInput<typeof agentsRpc>): Promise<RpcOutput<typeof agentsRpc>> {
  const agentList = listAgents();
  const [agents, runtimes, issues, { runs: allRuns }] = await Promise.all([
    agentList,
    runMultica(["runtime", "list"]) as Promise<{ id: string; status: string }[]>,
    listIssues(runMultica, null),
    // One snapshot call for every agent's runs, or `agent tasks` per agent if that route fails.
    loadRuns((path) => multicaApi("GET", path), runMultica, () => agentList),
  ]);
  const onlineRuntimes = new Set(runtimes.filter((r) => r.status === "online").map((r) => r.id));
  const issueNames = new Map(issues.map((issue) => [issue.id, { identifier: issue.identifier, title: issue.title }]));
  return agents.map((agent) => {
    const { working, activeRuns, lastRun } = summarizeRuns(allRuns.filter((run) => run.agent_id === agent.id));
    return {
      id: agent.id,
      name: agent.name,
      runtimeOnline: onlineRuntimes.has(agent.runtime_id),
      working,
      activeRuns: activeRuns.map((run) => toRun(run, agent.name, issueNames)),
      lastRun: lastRun ? toRun(lastRun, agent.name, issueNames) : null,
    };
  });
}

export async function getComments({ issueId }: RpcInput<typeof commentsRpc>): Promise<RpcOutput<typeof commentsRpc>> {
  const agentList = listAgents();
  const [agents, people, comments, activeRuns] = await Promise.all([
    mentionableAgents(agentList),
    loadPeople(agentList),
    runMultica(["issue", "comment", "list", issueId]) as Promise<RawComment[] | null>,
    runMultica(["issue", "runs", issueId, "--active"]) as Promise<RawRun[] | null>,
  ]);
  const toComment = (raw: RawComment) => ({
    id: raw.id,
    authorName: people.get(raw.author_id) ?? (raw.author_type === "agent" ? "Agent" : "Member"),
    authorIsAgent: raw.author_type === "agent",
    content: raw.content,
    createdAt: raw.created_at,
  });
  const threads = buildThreads(comments ?? []).map(({ root, replies }) => ({
    root: toComment(root),
    replies: replies.map(toComment),
  }));
  const workingAgents = [...new Set((activeRuns ?? []).map((run) => people.get(run.agent_id ?? "") ?? "Agent"))];
  return {
    threads,
    workingAgents,
    agents,
  };
}

// Whether this CLI takes --idempotency-key; learnt from the first refusal.
let keysUnsupported = false;

export async function addComment({ issueId, content, parentId, clientId, retry, since }: RpcInput<typeof addCommentRpc>): Promise<RpcOutput<typeof addCommentRpc>> {
  if (!content.trim()) throw new Error("A comment needs some text.");
  if (content.length > COMMENT_LIMIT) throw new Error(`A comment holds at most ${COMMENT_LIMIT.toLocaleString("en-US")} characters; this one has ${content.length.toLocaleString("en-US")}.`);
  const args = ["issue", "comment", "add", issueId, "--content-stdin"];
  if (parentId) args.push("--parent", parentId);
  const post = async (key: string | null) => {
    try {
      const { output, stderr } = await runMulticaWithStdin(key ? [...args, "--idempotency-key", key] : args, content, { timeoutMs: COMMENT_TIMEOUT_MS });
      return { id: (output as { id: string }).id, replayed: replayed(stderr) };
    } catch (error) {
      throw new Error(failureMessage(error as Error, error instanceof CliTimeoutError));
    }
  };
  let result: { id: string; replayed: boolean };
  if (clientId && !keysUnsupported) {
    try {
      result = await post(idempotencyKey(clientId));
    } catch (error) {
      if (!keyUnsupported((error as Error).message)) throw error;
      keysUnsupported = true;
      result = await postUnkeyed();
    }
  } else result = await postUnkeyed();
  publish([issueTopic(issueId)]);
  return result;

  // Without a key, a retry first looks for what an earlier attempt may have posted.
  async function postUnkeyed() {
    if (retry) {
      const [userId, comments] = await Promise.all([currentUserId(), runMultica(["issue", "comment", "list", issueId]) as Promise<RawComment[] | null>]);
      const earlier = findEarlier(comments ?? [], { userId, parentId: parentId ?? null, content, since });
      if (earlier) return { id: earlier.id, replayed: true };
    }
    return post(null);
  }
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
  publish([TOPICS.issues, issueTopic(issueId)]);
  const [issue, people] = await Promise.all([runMultica(["issue", "get", issueId]) as Promise<RawIssue>, loadPeople()]);
  return { assigneeName: toCard(issue, people).assigneeName };
}

export async function whoami(_: RpcInput<typeof whoamiRpc>): Promise<RpcOutput<typeof whoamiRpc>> {
  const [userId, agents] = await Promise.all([currentUserId(), listAgents()]);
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
  publish([TOPICS.issues, issueTopic(issueId)]);
  return { ok: true };
}

interface RawSearchHit extends RawIssue {
  number?: number;
  match_source?: string;
  matched_comment_snippet?: string | null;
  matched_description_snippet?: string | null;
}

// Search runs on every (debounced) keystroke, so the names it shows (people, agents' emojis and
// projects) are looked up once a minute per connection, not per search. A failed lookup only costs
// the names.
const NAMES_TTL_MS = 60_000;
type SearchNames = { people: Map<string, string>; emojis: Map<string, string>; projects: Map<string, { title: string; icon: string | null }> };
const searchNames = perConnection<{ at: number; names: Promise<SearchNames> }>();

function namesForSearch(): Promise<SearchNames> {
  const cached = searchNames.get();
  if (cached && Date.now() - cached.at < NAMES_TTL_MS) return cached.names;
  const agentList = listAgents();
  const names = Promise.all([
    loadPeople(agentList).catch(() => new Map<string, string>()),
    agentList.then(agentEmojis, () => new Map<string, string>()),
    (runMultica(["project", "list"]) as Promise<RawProject[]>).then(projectInfo, () => new Map()),
  ]).then(([people, emojis, projects]) => ({ people, emojis, projects }));
  searchNames.set({ at: Date.now(), names });
  return names;
}

export async function searchIssues({ query, includeClosed, limit }: RpcInput<typeof searchRpc>): Promise<RpcOutput<typeof searchRpc>> {
  const [result, names] = await Promise.all([
    runMultica(searchArgs(query.trim(), { includeClosed, limit })) as Promise<{ issues: RawSearchHit[] } | null>,
    namesForSearch(),
  ]);
  return (result?.issues ?? []).map((issue) => {
    const card = toCard(issue, names.people, null, names.projects, names.emojis);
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
const STATUS_FIELDS = "id,identifier,title,status,status_name,status_category";
const STATUS_PAGES = 5;

interface TicketFacts {
  title: string;
  status: { name: string; category: string };
}

// Titles and statuses for the tickets in view. A few `issue list` pages (100 tickets each, stopping
// as soon as every ticket is found) instead of one `issue get` per row; only tickets the list
// does not return (closed ones, say) fall back to `issue get`.
async function loadTicketFacts(issueIds: string[]): Promise<Map<string, TicketFacts>> {
  const wanted = new Set(issueIds);
  const facts = new Map<string, TicketFacts>();
  const note = (issue: RawIssue) => facts.set(issue.id, { title: issue.title, status: { name: issue.status_name || issue.status, category: issue.status_category } });
  for (let offset = 0; wanted.size > facts.size && offset < STATUS_PAGES * 100; offset += 100) {
    const page = (await runMultica(["issue", "list", "--limit", "100", "--offset", String(offset), "--fields", STATUS_FIELDS])) as { issues: RawIssue[]; has_more: boolean };
    for (const issue of page.issues) if (wanted.has(issue.id)) note(issue);
    if (!page.has_more || page.issues.length === 0) break;
  }
  const missing = issueIds.filter((id) => !facts.has(id));
  const fetched = await Promise.all(missing.map((id) => (runMultica(["issue", "get", id]) as Promise<RawIssue>).catch(() => null)));
  for (const issue of fetched) if (issue) note(issue);
  return facts;
}

export async function getInboxList({ filter }: RpcInput<typeof inboxListRpc>): Promise<RpcOutput<typeof inboxListRpc>> {
  const agentList = listAgents();
  // The Working mark only matters on the Inbox tab.
  const [rawNotifications, agents, activity] = await Promise.all([
    runMultica(inboxListArgs(filter)) as Promise<(RawNotification & RawSnoozed)[] | null>,
    agentList.catch(() => [] as RawAgent[]),
    filter === "inbox" ? loadActivity(agentList) : Promise.resolve(new Map<string, IssueActivity>()),
  ]);
  const raw = rawNotifications ?? [];
  const entries = groupInbox(filter === "snoozed" ? fromSnoozed(raw) : raw).slice(0, INBOX_LIST_LIMIT);
  const snoozedUntil = new Map(filter === "snoozed" ? raw.flatMap((row) => (row.issue_id && row.snoozed_until ? [[row.issue_id, row.snoozed_until] as const] : [])) : []);
  const facts = await loadTicketFacts(entries.map((entry) => entry.issueId));
  const avatars = new Map(agents.map((agent) => [agent.id, emojiAvatar(agent.avatar_url)]));
  return entries.flatMap((entry) => {
    const ticket = facts.get(entry.issueId);
    if (!ticket) return [];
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
        actor: { name: entry.actorName, kind: entry.actorKind, emoji: entry.actorKind === "agent" && entry.actorId ? (avatars.get(entry.actorId) ?? null) : null },
        status: ticket.status,
        activity: activity.get(entry.issueId) ?? null,
        ...(snoozedUntil.has(entry.issueId) ? { snoozedUntil: snoozedUntil.get(entry.issueId)! } : {}),
      },
    ];
  });
}

export async function runInboxAction({ issueId, notificationId, action, until }: RpcInput<typeof inboxActionRpc>): Promise<RpcOutput<typeof inboxActionRpc>> {
  await runMultica(inboxActionArgs(issueId, notificationId, action, until));
  publish([TOPICS.inbox]);
  return { ok: true };
}

export async function runInboxBulk({ action }: RpcInput<typeof inboxBulkRpc>): Promise<RpcOutput<typeof inboxBulkRpc>> {
  await runMultica(inboxBulkArgs(action));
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
  return mentionableAgents(listAgents());
}

export async function quickCreate({ agentId, prompt, projectId }: RpcInput<typeof quickCreateRpc>): Promise<RpcOutput<typeof quickCreateRpc>> {
  await multicaApi("POST", "/api/issues/quick-create", { agent_id: agentId, prompt, ...(projectId ? { project_id: projectId } : {}) });
  publish([TOPICS.issues]);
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
  publish([TOPICS.issues]);
  return { id: issue.id, identifier: issue.identifier };
}

export async function updateIssue({ issueId, change }: RpcInput<typeof updateIssueRpc>): Promise<RpcOutput<typeof updateIssueRpc>> {
  if (change.kind === "description") await runMulticaWithStdin(updateArgs(issueId, change), change.value);
  else await runMultica(updateArgs(issueId, change));
  publish([TOPICS.issues, issueTopic(issueId)]);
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
    loadPeople(),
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
      statusName: child.status_name || statusNames.get(child.status) || child.status,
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
  publish([TOPICS.runs, issueTopic(issueId)]);
  return { ok: true };
}

// The workspaces a profile can open (the default login when null), for the connection settings.
export async function listWorkspaces({ profile }: RpcInput<typeof workspacesRpc>): Promise<RpcOutput<typeof workspacesRpc>> {
  const workspaces = (await withConnection({ ...DEFAULT_CONNECTION, profile }, () => runMultica(["workspace", "list"]))) as { id: string; name: string }[];
  return workspaces.map(({ id, name }) => ({ id, name }));
}
