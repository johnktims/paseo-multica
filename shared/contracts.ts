import { defineRpc as defineSdkRpc, defineSettings, defineSubscription } from "@getpaseo/plugin";
import { z } from "zod";

// Connections: the Multica instances one host can show (a CLI profile and/or a workspace id). The
// default connection is the CLI's own login and default workspace; it is always there and isn't
// stored. Every RPC input carries the connection it is for (null or missing: the default).
export const DEFAULT_CONNECTION_ID = "default";

// What reaches the CLI as a positional argument or a file path is checked here. A Multica id (a
// UUID, or a key like LUM-12) or a status key can't start with "-", so it is never read as a flag.
export const recordId = z.string().max(100).regex(/^[A-Za-z0-9][A-Za-z0-9-]*$/, "Not a valid id");
const statusKey = z.string().max(100).regex(/^[A-Za-z0-9][\w-]*$/, "Not a status key");
// A CLI profile name becomes a directory under ~/.multica/profiles: no separators, no "." or "..".
export const profileName = z.string().max(64).regex(/^\w[\w.-]*$/, "Not a profile name");
const connectionId = z.string().min(1).max(100).regex(/^[\w-]+$/, "Not a connection id");

export const connection = z.object({
  id: connectionId,
  label: z.string().min(1),
  profile: profileName.nullable(),
  workspaceId: recordId.nullable(),
  // "paseo": the host's own Paseo workspaces and agents as tickets, no Multica involved (issue #87).
  // Absent (every connection saved before it existed) is "multica".
  type: z.enum(["multica", "paseo"]).optional(),
});
export type Connection = z.infer<typeof connection>;
const connectionField = { connection: connectionId.nullable().optional() };

function defineRpc<Shape extends z.ZodRawShape, O extends z.ZodType>(definition: { name: string; input: z.ZodObject<Shape>; output: O }) {
  return defineSdkRpc({ ...definition, input: definition.input.extend(connectionField) });
}

export const connectionsSettings = defineSettings({
  id: "connections",
  scope: "host",
  version: 1,
  // `defaultLabel`: the name the user gave the default connection (Settings → Connections → Edit);
  // without one it is named after its workspace.
  schema: z.object({ connections: z.array(connection).default([]), defaultLabel: z.string().min(1).max(60).optional() }),
});

// The id of the "Local (Paseo)" connection; a host has at most one.
export const LOCAL_CONNECTION_ID = "paseo";

export function isLocalConnection(connection: Pick<Connection, "type">): boolean {
  return connection.type === "paseo";
}

// Whether this host's Paseo exposes what the "Local (Paseo)" connection reads, for the settings.
// `hooks`: whether it has agent lifecycle hooks, without which local agents get no tools and nothing
// is pushed for them (absent from a host before SWE-2524).
export const localSupportRpc = defineRpc({
  name: "multica.local.support",
  input: z.object({}),
  output: z.object({ available: z.boolean(), reason: z.string().nullable(), hooks: z.boolean().optional() }),
});

// The host's connections, the default first, for the navigation's switcher.
export const connectionsRpc = defineRpc({
  name: "multica.connections",
  input: z.object({}),
  // `local`: the connection reads this host's Paseo (a "Local (Paseo)" connection, or the default
  // one on a host without Multica). Missing from older servers.
  output: z.array(z.object({ id: z.string(), label: z.string(), local: z.boolean().optional() })),
});

// The workspaces a profile (null: the default login) can open, to pick one in the settings.
export const workspacesRpc = defineRpc({
  name: "multica.workspaces",
  input: z.object({ profile: profileName.nullable() }),
  output: z.array(z.object({ id: z.string(), name: z.string() })),
});

const projectSummary = z.object({
  id: z.string(),
  title: z.string(),
  issueCount: z.number(),
  lastActivityAt: z.string().nullable(),
});

// An assignee picked from those: a Multica agent's id, or on a local connection "provider/model"
// (model ids may carry dots, colons, slashes or an @).
const agentChoiceId = z.string().max(200).regex(/^[A-Za-z0-9][A-Za-z0-9._:/@-]*$/, "Not a valid agent");

// An agent the assignee pickers offer. On a local connection each provider's models are separate
// choices ("provider/model" ids) and `group` is the provider they are listed under.
const agentChoice = z.object({ id: z.string(), name: z.string(), group: z.string().optional() });
export type AgentChoice = z.infer<typeof agentChoice>;

const tree = z.object({
  folders: z.array(
    z.object({
      id: z.string(),
      name: z.string(),
      parentId: z.string().nullable(),
      projects: z.array(projectSummary),
    }),
  ),
  unfiled: z.array(projectSummary),
  foldersError: z.string().nullable(),
});

// What an agent is doing on a ticket: running, queued behind something, or waiting on you.
export const ACTIVITY_STATES = ["running", "queued", "waiting"] as const;
export type ActivityState = (typeof ACTIVITY_STATES)[number];

const issueCard = z.object({
  id: z.string(),
  identifier: z.string(),
  title: z.string(),
  statusCategory: z.string(),
  statusName: z.string(),
  statusKey: z.string(),
  priority: z.string(),
  assigneeName: z.string().nullable(),
  // An agent assignee's emoji avatar, when it has one; people and other agents show initials.
  assigneeEmoji: z.string().nullable().optional(),
  assigneeId: z.string().nullable(),
  assigneeType: z.string().nullable(),
  creatorId: z.string().nullable(),
  blockedCount: z.number(),
  projectId: z.string().nullable(),
  lastActivityAt: z.string().nullable(),
  // True while an agent run on this ticket is queued, dispatched or running.
  active: z.boolean().optional(),
  // Which: `running` when a run has status running, `queued` when the only active runs are queued,
  // dispatched or waiting for a local directory. Absent when nothing is active. `waiting` (issue
  // #96): the agent is blocked on the owner, a pending permission on a local connection; Multica
  // connections never send it.
  activity: z
    .object({ state: z.enum(ACTIVITY_STATES), agentId: z.string().optional(), agentName: z.string().optional(), agentEmoji: z.string().optional() })
    .optional(),
  // Card anatomy (issue #8). Optional so older servers and hand-built cards still parse.
  projectName: z.string().nullable().optional(),
  projectIcon: z.string().nullable().optional(),
  labels: z.array(z.object({ id: z.string(), name: z.string(), color: z.string() })).optional(),
  updatedAt: z.string().nullable().optional(),
});

const run = z.object({
  id: z.string(),
  agentName: z.string(),
  status: z.string(),
  issueId: z.string().nullable(),
  issueIdentifier: z.string().nullable(),
  issueTitle: z.string().nullable(),
  startedAt: z.string().nullable(),
  summary: z.string().nullable(),
  // A run on no ticket (issue #157): a chat turn (Multica's `kind: "chat"`, with its chat and the
  // chat's title when known) or a Quick Create. Missing on older hosts and for ticket runs.
  chat: z.object({ id: z.string(), title: z.string().nullable() }).nullable().optional(),
  quickCreate: z.boolean().optional(),
});

const agentSummary = z.object({
  id: z.string(),
  name: z.string(),
  runtimeOnline: z.boolean(),
  working: z.boolean(),
  // Local connections (issue #96): one row per provider and model, `group` naming the provider, and
  // `waiting` while one of its agents waits on you (a pending permission). Multica sends neither.
  group: z.string().optional(),
  waiting: z.boolean().optional(),
  activeRuns: z.array(run),
  lastRun: run.nullable(),
});

export type ProjectSummary = z.infer<typeof projectSummary>;
export type Tree = z.infer<typeof tree>;
export type IssueCard = z.infer<typeof issueCard>;
export type Run = z.infer<typeof run>;
export type AgentSummary = z.infer<typeof agentSummary>;

export const treeRpc = defineRpc({
  name: "multica.tree",
  input: z.object({}),
  output: tree,
});

export const issuesRpc = defineRpc({
  name: "multica.issues",
  // `fresh`: list every ticket again instead of answering from the server's copy (pull to refresh).
  input: z.object({ projectIds: z.array(recordId).nullable(), fresh: z.boolean().optional() }),
  output: z.array(issueCard),
});

// The board's tickets as changes since the version the client has (shared/issues-delta.ts;
// performance round 3). `since` null, or a version the server no longer keeps: every ticket. A host
// without it answers "Unknown plugin RPC" and the client asks issuesRpc instead.
export const issuesSinceRpc = defineRpc({
  name: "multica.issues.since",
  input: z.object({ projectIds: z.array(recordId).nullable(), since: z.string().nullable() }),
  output: z.object({ version: z.string(), full: z.boolean(), rows: z.array(issueCard), removed: z.array(z.string()), order: z.number(), ids: z.array(z.string()).optional() }),
});

export const issueRpc = defineRpc({
  name: "multica.issue",
  input: z.object({ id: recordId }),
  output: issueCard.extend({
    description: z.string(),
    runs: z.array(run),
    agents: z.array(agentChoice),
    details: z.object({
      labels: z.array(z.object({ id: z.string(), name: z.string(), color: z.string() })),
      project: z.string().nullable(),
      parent: z.object({ id: z.string(), identifier: z.string(), title: z.string() }).nullable(),
      subIssues: z.number(),
      blockedBy: z.array(z.object({ id: z.string(), identifier: z.string(), status: z.string(), manual: z.boolean() })),
      blocking: z.array(z.object({ identifier: z.string(), status: z.string() })),
      dueDate: z.string().nullable(),
      startDate: z.string().nullable(),
      stage: z.number().nullable(),
      createdBy: z.string().nullable(),
      createdAt: z.string(),
      updatedAt: z.string(),
      properties: z.array(z.object({ name: z.string(), value: z.string() })),
    }),
  }),
});

export const agentsRpc = defineRpc({
  name: "multica.agents",
  input: z.object({}),
  output: z.array(agentSummary),
});

export const ATTACHMENT_LIMIT = 10 * 1024 * 1024;
export const attachmentRpc = defineRpc({
  name: "multica.attachment",
  input: z.object({ attachmentId: recordId }),
  output: z.instanceof(Uint8Array),
});

const attachment = z.object({
  id: recordId,
  name: z.string(),
  contentType: z.string(),
  size: z.number(),
  width: z.number().optional(),
  height: z.number().optional(),
  // Only nonstandard addresses already present in the message are needed for matching.
  aliases: z.array(z.string()).optional(),
});
export type Attachment = z.infer<typeof attachment>;

// An image picked or pasted in a composer (SWE-1658), handed to the message's host before Send:
// `data` is its bytes in base64. The host answers with an id the send then names in `files`. A host
// without it answers "Unknown plugin RPC": its plugin can't take images yet.
export const STAGED_IMAGE_TYPES = ["image/png", "image/jpeg", "image/gif", "image/webp"] as const;
export const stagedFile = z.object({
  id: recordId,
  name: z.string(),
  contentType: z.string(),
  size: z.number(),
  width: z.number().optional(),
  height: z.number().optional(),
});
export type StagedFile = z.infer<typeof stagedFile>;
export const MAX_FILES = 10;
export const attachmentStageRpc = defineRpc({
  name: "multica.attachment.stage",
  // Base64 of at most ATTACHMENT_LIMIT bytes, with room for a data: prefix.
  input: z.object({ name: z.string().max(300), contentType: z.string().max(100), data: z.string().max(Math.ceil((ATTACHMENT_LIMIT * 4) / 3) + 200) }),
  output: stagedFile,
});
const stagedIds = z.array(recordId).max(MAX_FILES);

const comment = z.object({
  files: z.array(attachment).optional(),
  id: z.string(),
  authorName: z.string(),
  authorIsAgent: z.boolean(),
  content: z.string(),
  createdAt: z.string(),
  // Yours (issue #188): a queued comment of yours can be sent into the running turn, edited or
  // withdrawn. Missing from older servers: treated as not yours.
  mine: z.boolean().optional(),
  // How many files it carries; Multica can't add those to a running turn.
  attachments: z.number().optional(),
});

const commentCursor = z.object({ at: z.iso.datetime({ offset: true }), id: recordId });
export type CommentCursor = z.infer<typeof commentCursor>;

const thread = z.object({ root: comment, replies: z.array(comment), olderReplies: commentCursor.optional() });

export type Comment = z.infer<typeof comment>;
export type Thread = z.infer<typeof thread>;

const commentsOutput = z.object({
  threads: z.array(thread),
  workingAgents: z.array(z.string()),
  agents: z.array(z.object({ id: z.string(), name: z.string() })),
});

export const commentsRpc = defineRpc({
  name: "multica.comments",
  input: z.object({ issueId: recordId }),
  output: commentsOutput,
});

export const commentPageRpc = defineRpc({
  name: "multica.comments.page",
  input: z.object({ issueId: recordId, order: z.enum(["oldest", "latest"]), cursor: commentCursor.nullable() }),
  output: commentsOutput.extend({ next: commentCursor.optional() }),
});

export const commentRepliesRpc = defineRpc({
  name: "multica.comments.replies",
  input: z.object({ issueId: recordId, rootId: recordId, before: commentCursor.nullable() }),
  output: z.object({ replies: z.array(comment), next: commentCursor.optional() }),
});

// A long list as the changes since the client's version (shared/issues-delta.ts, performance round 3).
const listDelta = <T extends z.ZodTypeAny>(item: T) =>
  z.object({ version: z.string(), full: z.boolean(), rows: z.array(item), removed: z.array(z.string()), order: z.number(), ids: z.array(z.string()).optional() });

// A ticket's comments with the threads as changes since `since` (a thread by its first comment's id).
// A host without it answers "Unknown plugin RPC" and the client asks commentsRpc instead.
export const commentsSinceRpc = defineRpc({
  name: "multica.comments.since",
  input: z.object({ issueId: recordId, since: z.string().nullable() }),
  output: z.object({ version: z.string(), rest: commentsOutput.omit({ threads: true }), list: listDelta(thread) }),
});

// `clientId` is the send's id in the device's outbox (client/outbox.ts): Multica gets it as the
// comment's idempotency key, so sending the same entry again never posts it twice. `retry` says an
// earlier attempt may have reached Multica; `since` is when the entry was queued (for servers whose
// CLI has no idempotency key, the handler then looks for the comment before posting it again).
export const outboxId = z.string().regex(/^[A-Za-z0-9_-]{8,64}$/, "Not an outbox id");
export const addCommentRpc = defineRpc({
  name: "multica.comment.add",
  input: z.object({
    issueId: recordId,
    content: z.string(),
    parentId: recordId.nullable(),
    clientId: outboxId.optional(),
    retry: z.boolean().optional(),
    since: z.string().max(40).optional(),
    // Images staged on this host for it (attachmentStageRpc). A host from before them refuses the key.
    files: stagedIds.optional(),
  }),
  // `replayed`: an earlier attempt had already posted it, and this is that comment.
  output: z.object({ id: z.string(), replayed: z.boolean().optional() }),
});

// Multica pins: projects (favorites) and, from newer servers, issues.
const pins = z.object({
  projectIds: z.array(z.string()),
  issues: z.array(z.object({ id: z.string(), identifier: z.string(), title: z.string() })).optional(),
});

export type Pins = z.infer<typeof pins>;

export const pinsRpc = defineRpc({
  name: "multica.pins",
  input: z.object({}),
  output: pins,
});

export const setPinRpc = defineRpc({
  name: "multica.pin.set",
  input: z.object({ projectId: recordId, pinned: z.boolean() }),
  output: pins,
});

export const assignRpc = defineRpc({
  name: "multica.issue.assign",
  input: z.object({ issueId: recordId, agentId: agentChoiceId.nullable() }),
  output: z.object({ assigneeName: z.string().nullable() }),
});

export const whoamiRpc = defineRpc({
  name: "multica.whoami",
  input: z.object({}),
  output: z.object({ userId: z.string(), agentIds: z.array(z.string()) }),
});

export const statusesRpc = defineRpc({
  name: "multica.statuses",
  input: z.object({ projectId: recordId.nullable() }),
  output: z.array(z.object({ key: z.string(), name: z.string(), category: z.string(), position: z.number() })),
});

export const setStatusRpc = defineRpc({
  name: "multica.issue.status",
  input: z.object({ issueId: recordId, status: statusKey }),
  output: z.object({ ok: z.boolean() }),
});

const prSummary = z.object({
  repo: z.string(),
  number: z.number(),
  title: z.string(),
  url: z.string(),
  state: z.string(),
  isDraft: z.boolean(),
  additions: z.number(),
  deletions: z.number(),
  changedFiles: z.number(),
  reviewDecision: z.string().nullable(),
  mergeStateStatus: z.string().nullable(),
  checks: z.object({ passed: z.number(), skipped: z.number(), failed: z.number(), pending: z.number() }),
  canAdminMerge: z.boolean(),
  canEnableAutoMerge: z.boolean(),
  canDisableAutoMerge: z.boolean(),
  autoMergeOn: z.boolean(),
  mergeMethod: z.string(),
  headSha: z.string(),
  // The PR's head branch, to find a Paseo workspace on it (issue #63). Null when unknown.
  headBranch: z.string().nullable().optional(),
  error: z.string().nullable(),
});

export type PrSummary = z.infer<typeof prSummary>;

export const ticketPrsRpc = defineRpc({
  name: "multica.ticket.prs",
  input: z.object({ issueId: recordId }),
  output: z.array(prSummary),
});

// ---- Where agents work on this host (issue #63) ----

// A ticket's run directory on this host: the newest run with a working directory (one in flight
// first), when its runtime is this host's Multica daemon and the directory still exists. `path` is
// the resolved real path; `rawPath` what Multica reported. `reason` says why there is none.
export const ticketWorkDirRpc = defineRpc({
  name: "multica.ticket.workdir",
  input: z.object({ issueId: recordId }),
  output: z.object({
    path: z.string().nullable(),
    rawPath: z.string().nullable(),
    runId: z.string().nullable(),
    active: z.boolean(),
    reason: z.string().nullable(),
    // Whether this host allows running commands from tickets (commandSettings). Missing: an older server.
    commands: z.boolean().optional(),
  }),
});

// Running one command in a ticket's run directory (issue #62). The directory is never part of an
// input: the server resolves it from the ticket, the same way as ticketWorkDirRpc. The command text
// is the only thing the client sends, typed by the user who pressed Run.
export const commandSettings = defineSettings({
  id: "commands",
  scope: "host",
  version: 1,
  schema: z.object({ allow: z.boolean().catch(true).default(true) }),
});

// Per device and never sent anywhere: the last commands run here, and the quick chips.
export const DEFAULT_COMMAND_CHIPS = ["git status", "git diff --stat", "git log --oneline -10"];
export const COMMAND_HISTORY_MAX = 20;
export const commandPrefsSettings = defineSettings({
  id: "command-prompt",
  scope: "device",
  version: 1,
  schema: z.object({
    history: z.array(z.string()).catch([]).default([]),
    chips: z.array(z.string()).catch(DEFAULT_COMMAND_CHIPS).default(DEFAULT_COMMAND_CHIPS),
  }),
});
export type CommandPrefs = z.infer<typeof commandPrefsSettings.schema>;

export const COMMAND_MAX_LENGTH = 4000;
const commandText = z
  .string()
  .max(COMMAND_MAX_LENGTH)
  .refine((text) => text.trim().length > 0, "Type a command")
  .refine((text) => !text.includes("\0"), "A command can't contain a NUL character");

export const commandEvent = z.discriminatedUnion("type", [
  // `remainingMs` until the timeout; `maxRemainingMs` until the furthest "Keep running" allows.
  z.object({ type: z.literal("started"), dir: z.string(), shell: z.string(), remainingMs: z.number(), maxRemainingMs: z.number() }),
  // Merged stdout and stderr. `dropped`: characters skipped before `text` because they exceeded the cap.
  z.object({ type: z.literal("output"), text: z.string(), dropped: z.number() }),
  z.object({ type: z.literal("deadline"), remainingMs: z.number(), maxRemainingMs: z.number() }),
  z.object({
    type: z.literal("exit"),
    code: z.number().nullable(),
    signal: z.string().nullable(),
    durationMs: z.number(),
    truncated: z.boolean(),
    timedOut: z.boolean(),
    stopped: z.boolean(),
  }),
]);
export type CommandEvent = z.infer<typeof commandEvent>;

export const commandRunSubscription = defineSubscription({
  name: "multica.command.run",
  input: z.object({ ...connectionField, issueId: recordId, identifier: recordId.optional(), command: commandText }),
  event: commandEvent,
});

export const commandStopRpc = defineRpc({
  name: "multica.command.stop",
  input: z.object({ issueId: recordId }),
  output: z.object({ ok: z.boolean() }),
});

// "Keep running": moves the timeout later, up to the run's limit. null: nothing is running.
export const commandExtendRpc = defineRpc({
  name: "multica.command.extend",
  input: z.object({ issueId: recordId }),
  output: z.object({ remainingMs: z.number(), maxRemainingMs: z.number() }).nullable(),
});

// The run directories on this host that still exist, newest run per ticket, to show the ticket on
// the Paseo workspace that contains one.
export const runWorkDirsRpc = defineRpc({
  name: "multica.workdirs",
  input: z.object({}),
  output: z.array(z.object({ issueId: z.string(), path: z.string(), rawPath: z.string(), active: z.boolean() })),
});

// ---- Pull request review (issue #20) ----

export const MERGE_METHODS = ["merge", "squash", "rebase"] as const;
export type MergeMethod = (typeof MERGE_METHODS)[number];
const side = z.enum(["LEFT", "RIGHT"]);
const ghLogin = z.string().regex(/^[\w.-]+(\/[\w.-]+)?(\[bot\])?$/, "Not a GitHub login");
const nodeId = z.string().regex(/^[\w=-]+$/, "Not a GitHub node id").max(200);
// "owner/name". Neither part may be "." or "..": the name goes into REST paths.
const repoName = z.string().regex(/^(?!\.\.?\/)[\w.-]+\/(?!\.\.?$)[\w.-]+$/, "Not a repo");
const prNumber = z.number().int().positive();
const lineNo = z.number().int().positive();
// A repository path as it appears in a diff: no "..", no leading slash, no control characters.
export const filePath = z
  .string()
  .min(1)
  .max(1000)
  .refine((path) => !path.startsWith("/") && !path.split("/").includes("..") && !/[\0-\x1f]/.test(path), "Not a file path");

const patchLine = z.object({ kind: z.enum(["add", "del", "ctx"]), old: z.number().nullable(), new: z.number().nullable(), text: z.string() });
const patchFile = z.object({
  path: z.string(),
  oldPath: z.string().nullable(),
  status: z.enum(["added", "deleted", "renamed", "modified"]),
  binary: z.boolean(),
  additions: z.number(),
  deletions: z.number(),
  truncated: z.boolean(),
  hunks: z.array(z.object({ oldStart: z.number(), oldLines: z.number(), newStart: z.number(), newLines: z.number(), section: z.string(), lines: z.array(patchLine) })),
});

const check = z.object({
  name: z.string(),
  result: z.enum(["passed", "skipped", "failed", "pending"]),
  url: z.string().nullable(),
  jobId: z.number().nullable(),
  runId: z.number().nullable().optional(),
});

const reviewThread = z.object({
  id: z.string(),
  path: z.string(),
  line: z.number().nullable(),
  startLine: z.number().nullable(),
  originalLine: z.number().nullable(),
  originalStartLine: z.number().nullable(),
  side,
  isResolved: z.boolean(),
  isOutdated: z.boolean(),
  canReply: z.boolean(),
  canResolve: z.boolean(),
  canUnresolve: z.boolean(),
  comments: z.array(z.object({ id: z.string(), author: z.string(), body: z.string(), at: z.string(), pending: z.boolean(), diffHunk: z.string() })),
});

export const prPageSchema = z.object({
  pr: z.object({
    id: z.string(),
    repo: z.string(),
    number: z.number(),
    title: z.string(),
    body: z.string(),
    url: z.string(),
    state: z.enum(["OPEN", "CLOSED", "MERGED"]),
    isDraft: z.boolean(),
    locked: z.boolean(),
    author: z.string(),
    headRef: z.string(),
    baseRef: z.string(),
    headSha: z.string(),
    additions: z.number(),
    deletions: z.number(),
    changedFiles: z.number(),
    reviewDecision: z.string().nullable(),
    mergeable: z.string(),
    mergeStateStatus: z.string(),
    autoMergeMethod: z.string().nullable(),
    assignees: z.array(z.string()),
    labels: z.array(z.object({ name: z.string(), color: z.string() })),
    reviewRequests: z.array(z.string()),
    createdAt: z.string(),
    updatedAt: z.string(),
  }),
  viewer: z.object({
    login: z.string(),
    permission: z.string().nullable(),
    isAuthor: z.boolean(),
    canAdminMerge: z.boolean(),
    canEnableAutoMerge: z.boolean(),
    canDisableAutoMerge: z.boolean(),
    canUpdate: z.boolean(),
    canUpdateBranch: z.boolean(),
    canClose: z.boolean(),
    canReopen: z.boolean(),
    canAssign: z.boolean(),
    canLabel: z.boolean(),
  }),
  repo: z.object({ mergeMethods: z.array(z.enum(MERGE_METHODS)), defaultMethod: z.enum(MERGE_METHODS), deleteBranchOnMerge: z.boolean(), autoMergeAllowed: z.boolean() }),
  reviews: z.array(z.object({ id: z.string(), author: z.string(), state: z.string(), body: z.string(), at: z.string(), isViewer: z.boolean() })),
  latestReviews: z.array(z.object({ id: z.string(), author: z.string(), state: z.string() })),
  comments: z.array(z.object({ id: z.string(), author: z.string(), body: z.string(), at: z.string() })),
  threads: z.array(reviewThread),
  pendingReview: z.object({ id: z.string(), comments: z.number() }).nullable(),
  checks: z.array(check),
  files: z.array(patchFile),
  truncated: z.boolean(),
});

export type PrPage = z.infer<typeof prPageSchema>;
export type ReviewThread = z.infer<typeof reviewThread>;

// The head commit the client had loaded when the user decided. Merge, review and line comments
// carry it, and the server refuses them when the branch has moved on since (see STALE_HEAD).
const reviewedSha = z.string().regex(/^[0-9a-f]{40,64}$/);

export const prOpSchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("comment"), body: z.string() }),
  // pendingReviewId: the pending review the client sees. GitHub's reads can lag a moment behind a
  // new pending review, so the server falls back to it rather than running `gh pr review`.
  z.object({ kind: z.literal("review"), event: z.enum(["APPROVE", "REQUEST_CHANGES", "COMMENT"]), body: z.string(), pendingReviewId: nodeId.nullable().optional(), headSha: reviewedSha }),
  z.object({ kind: z.literal("line_comment"), path: filePath, side, line: lineNo, startLine: lineNo.nullable(), body: z.string(), pending: z.boolean(), headSha: reviewedSha }),
  z.object({ kind: z.literal("reply"), threadId: nodeId, body: z.string() }),
  z.object({ kind: z.literal("resolve"), threadId: nodeId, resolved: z.boolean() }),
  z.object({ kind: z.literal("discard_review") }),
  z.object({ kind: z.literal("delete_pending_comment"), commentId: nodeId }),
  z.object({ kind: z.literal("dismiss"), reviewId: nodeId, message: z.string() }),
  z.object({ kind: z.literal("merge"), method: z.enum(MERGE_METHODS), mode: z.enum(["now", "admin", "auto"]), deleteBranch: z.boolean(), headSha: reviewedSha }),
  z.object({ kind: z.literal("auto_off") }),
  z.object({ kind: z.literal("update_branch"), rebase: z.boolean() }),
  z.object({ kind: z.literal("ready") }),
  z.object({ kind: z.literal("to_draft") }),
  z.object({ kind: z.literal("close"), deleteBranch: z.boolean(), comment: z.string() }),
  z.object({ kind: z.literal("reopen") }),
  z.object({
    kind: z.literal("edit"),
    title: z.string().nullable(),
    body: z.string().nullable(),
    addAssignees: z.array(ghLogin),
    removeAssignees: z.array(ghLogin),
    addReviewers: z.array(ghLogin),
    removeReviewers: z.array(ghLogin),
    addLabels: z.array(z.string().min(1).max(100)),
    removeLabels: z.array(z.string().min(1).max(100)),
  }),
  z.object({ kind: z.literal("rerun_failed") }),
]);
export type PrOp = z.infer<typeof prOpSchema>;

const prTarget = z.object({ repo: repoName, number: prNumber });

export const prPageRpc = defineRpc({
  name: "multica.pr.page",
  input: prTarget,
  output: prPageSchema,
});

// Lines of a file at a commit, for expanding diff context. 1-based and inclusive.
export const prFileLinesRpc = defineRpc({
  name: "multica.pr.file-lines",
  input: z.object({ repo: repoName, sha: z.string().regex(/^[0-9a-f]{7,64}$/), path: filePath, start: lineNo, end: lineNo }),
  output: z.object({ start: z.number(), lines: z.array(z.string()) }),
});

// Who can be assigned or asked to review, and the repo's labels: for the editors.
export const prOptionsRpc = defineRpc({
  name: "multica.pr.options",
  input: z.object({ repo: repoName }),
  output: z.object({ users: z.array(z.object({ login: z.string(), name: z.string().nullable() })), labels: z.array(z.object({ name: z.string(), color: z.string() })) }),
});

export const prOpPreviewRpc = defineRpc({
  name: "multica.pr.op-preview",
  input: prTarget.extend({ op: prOpSchema }),
  output: z.object({ commands: z.array(z.string()) }),
});

export const prOpRunRpc = defineRpc({
  name: "multica.pr.op-run",
  input: prTarget.extend({ op: prOpSchema }),
  output: z.object({ message: z.string() }),
});

const prListRow = z.object({
  issueId: z.string(),
  identifier: z.string(),
  ticketTitle: z.string(),
  repo: z.string(),
  number: z.number(),
  title: z.string(),
  url: z.string(),
  author: z.string(),
  isDraft: z.boolean(),
  additions: z.number(),
  deletions: z.number(),
  changedFiles: z.number(),
  checks: z.object({ passed: z.number(), skipped: z.number(), failed: z.number(), pending: z.number() }),
  reviewDecision: z.string().nullable(),
  viewerReview: z.string().nullable(),
  viewerIsAuthor: z.boolean(),
  reviewRequested: z.boolean(),
  mergeStateStatus: z.string().nullable(),
  updatedAt: z.string(),
  // The PR's branch, for Search. Optional: older hosts don't send it.
  branch: z.string().optional(),
});
export type PrListRow = z.infer<typeof prListRow>;

// Open PRs linked to Multica tickets: from links, descriptions and comments.
export const prListRpc = defineRpc({
  name: "multica.pr.list",
  input: z.object({ refresh: z.boolean().optional() }),
  output: z.object({ rows: z.array(prListRow), errors: z.array(z.string()), fetchedAt: z.string() }),
});

// Per device: files marked viewed (per PR and head commit), and how diffs are shown.
export const prSettings = defineSettings({
  id: "pr-review",
  scope: "device",
  version: 1,
  schema: z.object({
    viewed: z.record(z.string(), z.array(z.string())).default({}),
    split: z.boolean().default(false),
    // null: wrap on phones, scroll sideways on wide screens.
    wrap: z.boolean().nullable().default(null),
  }),
});
export type PrPrefs = z.infer<typeof prSettings.schema>;
export const PR_PREFS_DEFAULTS: PrPrefs = { viewed: {}, split: false, wrap: null };

export const jobStepsRpc = defineRpc({
  name: "multica.job.steps",
  input: z.object({ repo: repoName, jobId: z.number().int().positive() }),
  output: z.object({
    status: z.string(),
    conclusion: z.string().nullable(),
    steps: z.array(z.object({ number: z.number(), name: z.string(), status: z.string(), conclusion: z.string().nullable(), seconds: z.number().nullable() })),
  }),
});

export const stepLogRpc = defineRpc({
  name: "multica.job.step-log",
  input: z.object({ repo: repoName, jobId: z.number().int().positive(), step: z.number().int().nonnegative(), before: z.number().int().nonnegative().nullable() }),
  output: z.object({ lines: z.array(z.string()), start: z.number(), total: z.number() }),
});

export const BOARD_VIEWS = ["all", "mine", "working"] as const;
export type BoardViewName = (typeof BOARD_VIEWS)[number];

export const VIEW_DEFAULTS = {
  selection: "all",
  // null is Everyone. A list is the chips the filter button has selected.
  assignees: null as string[] | null,
  categories: ["in_progress", "todo"],
  quickCreateAgentId: null as string | null,
  boardView: "all" as BoardViewName,
};

// Saved before this version, when the plugin showed one host: those per-host values now sit under
// this key until a host claims them (see client/view-prefs.ts).
export const LEGACY_SOURCE = "*";

// Per Multica source (a host, or one of its connections): project ids, people and agents differ.
const sourcePrefs = z.object({
  selection: z.string().default(VIEW_DEFAULTS.selection),
  assignees: z.array(z.string()).nullable().default(VIEW_DEFAULTS.assignees),
  quickCreateAgentId: z.string().nullable().default(null),
});

export type SourcePrefs = z.infer<typeof sourcePrefs>;

// Version 1 defaulted the assignee filter to Me, My agents and Unassigned · mine, which hid tickets
// without the user asking. That exact list was the default, not a choice, so it becomes Everyone;
// any other list was picked by the user and stays.
const OLD_DEFAULT_ASSIGNEES = ["me", "my-agents", "unassigned-mine"];

function fromVersion1(values: Record<string, unknown>): Record<string, unknown> {
  const list = Array.isArray(values.assignees) ? (values.assignees as unknown[]) : null;
  const wasDefault = list !== null && list.length === OLD_DEFAULT_ASSIGNEES.length && OLD_DEFAULT_ASSIGNEES.every((key) => list.includes(key));
  return wasDefault ? { ...values, assignees: null } : values;
}

// Versions 1 and 2 had one host's values at the top level; version 3 keeps them per source.
export function migrateViewSettings(values: unknown, fromVersion: number): unknown {
  if (fromVersion >= 3) return values;
  let old = (values && typeof values === "object" ? values : {}) as Record<string, unknown>;
  if (fromVersion < 2) old = fromVersion1(old);
  return {
    categories: old.categories,
    boardView: old.boardView,
    sources: { [LEGACY_SOURCE]: { selection: old.selection, assignees: old.assignees, quickCreateAgentId: old.quickCreateAgentId } },
  };
}

const chatPlace = z.object({ source: z.string(), chatId: z.string() });
// The chat panel on this device, the same on every Multica screen (issue #105): whether it is open,
// expanded over the screen, the chat shown last (`last`, which a merged view opens) and per host the
// one shown last there (`byHost`, null for its list), which a ticket or a PR of that host opens.
const chatPanel = z.object({
  open: z.boolean().catch(false).default(false),
  expanded: z.boolean().catch(false).default(false),
  last: chatPlace.nullable().catch(null).default(null),
  byHost: z.record(z.string(), chatPlace.nullable()).catch({}).default({}),
});
export type ChatPanelPrefs = z.infer<typeof chatPanel>;
export const CHAT_PANEL_DEFAULTS: ChatPanelPrefs = { open: false, expanded: false, last: null, byHost: {} };

export const viewSettings = defineSettings({
  id: "view",
  scope: "device",
  version: 3,
  schema: z.object({
    categories: z.array(z.string()).default(VIEW_DEFAULTS.categories),
    boardView: z.enum(BOARD_VIEWS).catch(VIEW_DEFAULTS.boardView).default(VIEW_DEFAULTS.boardView),
    // Which hosts the navigation shows (client/host-selection.ts), and the one the board shows when
    // several are.
    // Legacy: older builds saved "All" or a list of hosts here. Read only until `hostsOff` is first saved.
    hostSelection: z.object({ all: z.boolean(), hosts: z.array(z.string()) }).catch({ all: true, hosts: [] }).default({ all: true, hosts: [] }),
    // The hosts turned off in the navigation (null: not saved yet, see hostsOff in client/host-selection.ts).
    hostsOff: z.array(z.string()).nullable().catch(null).default(null),
    boardHost: z.string().nullable().default(null),
    // The connection shown per host (client/hosts.tsx); a host not listed shows its default one.
    connections: z.record(z.string(), z.string()).default({}),
    // Whether the navigation's Projects entry is expanded. Absent (settings saved before this
    // existed) means open, so no schema version bump is needed.
    projectsOpen: z.boolean().catch(true).default(true),
    // Whether the navigation's Paseo section (issue #63) is expanded. Absent means open.
    paseoOpen: z.boolean().catch(true).default(true),
    // The host and connection (a source key) New issue created on last, offered first next time.
    lastCreateTarget: z.string().nullable().catch(null).default(null),
    sources: z.record(z.string(), sourcePrefs).default({}),
    // Chat (issue #100): whether the side panel is open on wide layouts, and the chat it showed last
    // (its source and id). Absent means closed.
    chat: chatPanel.catch(CHAT_PANEL_DEFAULTS).default(CHAT_PANEL_DEFAULTS),
  }),
  migrate: migrateViewSettings,
});

export type ViewSettings = z.infer<typeof viewSettings.schema>;

// What one source's screens read: the device-wide values and that source's own.
export type ViewPrefs = SourcePrefs & Pick<ViewSettings, "categories" | "boardView">;

// Device settings for the navigation itself, on the plugin's settings page.
export const navSettings = defineSettings({
  id: "navigation",
  scope: "device",
  version: 1,
  schema: z.object({
    splitInbox: z.boolean().catch(true).default(true),
    showHostButtons: z.boolean().default(true),
    // Host colour chosen on this device, by host id: a theme colour token (client/host-color.ts).
    // A host not listed, or listed with anything else, gets its automatic colour.
    hostColors: z.record(z.string(), z.string()).catch({}).default({}),
    // An explicit opt-out for opens from lists other than the Inbox. Older saves default to latest.
    openTicketsAtTop: z.boolean().catch(false).default(false),
    // The navigation's Paseo section: workspaces, agents and terminals (issue #63). Unset is on.
    showPaseo: z.boolean().catch(true).default(true),
    // Pull requests and tickets named in text open in the plugin (issue #126). Unset is on.
    openLinksInPlugin: z.boolean().catch(true).default(true),
  }),
});

// Appearance (issue #103), per device: whether the plugin's screens use Multica's colours (on, the
// default) or follow the Paseo theme.
export const appearanceSettings = defineSettings({
  id: "appearance",
  scope: "device",
  version: 1,
  schema: z.object({ multicaTheme: z.boolean().catch(true).default(true) }),
});
export type AppearanceSettings = z.infer<typeof appearanceSettings.schema>;

// Search (issue #61), per device: the last searches, the last tickets opened (on any host, so each
// names its source: the host and connection, see client/source-key.ts), and whether closed tickets
// are searched.
export const RECENT_LIMIT = 8;
const recentTicket = z.object({ source: z.string(), issueId: z.string(), identifier: z.string(), title: z.string(), at: z.string() });
export type RecentTicket = z.infer<typeof recentTicket>;
export const searchSettings = defineSettings({
  id: "search",
  scope: "device",
  version: 1,
  schema: z.object({
    queries: z.array(z.string()).catch([]).default([]),
    tickets: z.array(recentTicket).catch([]).default([]),
    // The old "Include closed" switch. Search now always includes closed tickets, as Multica's own
    // search does (issue #154); kept so a saved value still reads.
    includeClosed: z.boolean().catch(false).default(false),
  }),
});
export type SearchSettings = z.infer<typeof searchSettings.schema>;

export const activeTicketSettings = defineSettings({
  id: "active-tickets",
  scope: "device",
  version: 1,
  schema: z.object({ tickets: z.array(recentTicket).max(5).catch([]).default([]) }),
});

export const priorityTicketSettings = defineSettings({
  id: "priority-tickets",
  scope: "device",
  version: 1,
  schema: z.object({ tickets: z.array(recentTicket).catch([]).default([]) }),
});

// Inbox filters (issue #138, client/inbox-filter.ts), a superset of Multica's own inbox filters with
// its names. Values are never a bare id, since several hosts are several workspaces: a person or agent
// carries its connection's source key ("<source>|agent:<id>", "<source>|member:<user id>"), or is
// "me" (each connection's own user); labels, projects and statuses are by name ("name:<trimmed
// lower-case name>"), so the same name on several connections is one value and a row matches by its
// own host's value; "none" is no project / no assignee / no due date. `negated` lists the filters set
// to "is not". Checked when read, so a value a newer build writes is dropped by an older one rather
// than failing the whole setting.
const stringList = z.array(z.string().max(300)).max(200).catch([]).default([]);
export const inboxFiltersSchema = z.object({
  unread: z.boolean().catch(false).default(false),
  types: stringList,
  from: stringList,
  received: z.enum(["today", "last_7_days", "last_30_days"]).nullable().catch(null).default(null),
  statuses: stringList,
  priorities: stringList,
  // Agent status: an agent running or queued on the ticket, or none ("idle": it needs you).
  agent: z.enum(["running", "idle"]).nullable().catch(null).default(null),
  projects: stringList,
  assignees: stringList,
  labels: stringList,
  dueDates: stringList,
  hosts: stringList,
  negated: stringList,
  // The names of the people and agents picked, so a chip names them while their host is away and a
  // host on an older plugin (rows without actor ids) can still match From by name.
  names: z.record(z.string(), z.string().max(200)).catch({}).default({}),
});
export type InboxFilters = z.infer<typeof inboxFiltersSchema>;

// Saved inbox filters ("presets", shared/inbox-presets.ts), kept on each host in the plugin's data so
// they follow the user to every device; merged by id across the shown hosts, the higher `revision`
// winning, then the later `updatedAt` (clocks differ). A deleted preset stays as a marker
// (`deleted`, pruned after 30 days) so a host that was off doesn't bring it back.
export const inboxPresetSchema = z.object({
  id: z.string().min(1).max(80),
  name: z.string().max(80),
  filters: inboxFiltersSchema,
  position: z.number(),
  revision: z.number().int().min(0).catch(0).default(0),
  updatedAt: z.string(),
  deleted: z.boolean().optional(),
});
export type InboxPreset = z.infer<typeof inboxPresetSchema>;

// The filter in use on this device, and the preset it came from (null: none, or one since deleted).
// It changes only when the user changes it: not with the tab, the hosts shown, a reload or another
// screen. `presets` is the list as last merged, so presets show at once, and with every host down.
export const inboxFilterSettings = defineSettings({
  id: "inbox-filters",
  scope: "device",
  version: 1,
  schema: z.object({
    presetId: z.string().nullable().catch(null).default(null),
    filters: inboxFiltersSchema.catch(inboxFiltersSchema.parse({})).default(inboxFiltersSchema.parse({})),
    presets: z.array(inboxPresetSchema).catch([]).default([]),
  }),
});

export const inboxPresetsRpc = defineRpc({
  name: "multica.inbox.presets",
  input: z.object({}),
  output: z.array(inboxPresetSchema),
});

// Adds or replaces presets (each kept only if newer than the host's copy); answers the host's list.
export const inboxPresetsPutRpc = defineRpc({
  name: "multica.inbox.presets.put",
  input: z.object({ presets: z.array(inboxPresetSchema).min(1).max(100) }),
  output: z.array(inboxPresetSchema),
});

// Rapid review (issue #21), per device: after an action that hands a ticket back (a comment to the
// agent, a submitted review, a merge, archiving or snoozing from the inbox), open the next ticket that
// needs the owner. Off: stay on the ticket.
export const rapidSettings = defineSettings({
  id: "rapid-review",
  scope: "device",
  version: 1,
  schema: z.object({ jumpToNext: z.boolean().default(false) }),
});

// The comment outbox (issue #68, client/outbox.ts), per device: comments waiting to be sent, being
// sent, not sent, or sent and not yet shown by the ticket, so a reload or a closed app loses none.
const outboxEntrySchema = z.object({
  id: z.string(),
  source: z.string(),
  issueId: z.string(),
  identifier: z.string().nullable(),
  parentId: z.string().nullable(),
  content: z.string(),
  draftKey: z.string(),
  createdAt: z.string(),
  status: z.enum(["queued", "sending", "failed", "sent"]),
  attempts: z.number(),
  error: z.string().nullable(),
  failedStep: z.enum(["pr", "ticket"]).nullable(),
  commentId: z.string().nullable(),
  sentAt: z.string().nullable(),
  pr: z.object({ repo: z.string(), number: z.number(), body: z.string(), done: z.boolean() }).nullable(),
  dismissed: z.boolean(),
  priorityAt: z.string().optional(),
  // A chat message's typed text and the page it went with (issue #157), for Edit.
  context: z
    .object({
      text: z.string(),
      page: z.object({ kind: z.enum(["issue", "pr"]), id: z.string(), label: z.string(), title: z.string(), url: z.string().optional(), source: z.string() }),
    })
    .nullable()
    .optional()
    .catch(null),
  // Images staged on the message's host (SWE-1658).
  files: z.array(stagedFile).max(MAX_FILES).nullable().optional().catch(null),
});
export const outboxSettings = defineSettings({
  id: "outbox",
  scope: "device",
  version: 1,
  schema: z.object({ entries: z.array(outboxEntrySchema).catch([]).default([]) }),
});

// Keyboard (issues #49, #121), per device: the key that sends a comment, on a hardware keyboard.
// `sendKey` "paseo" (the default) follows Paseo: Enter sends and Shift+Enter types a new line;
// "enter" is the same, chosen; "mod-enter" makes Enter type a new line and Cmd/Ctrl+Enter send.
// Mod+Enter sends in every mode but the last needs it. `enterSends` is the setting before #121: only
// a device that turned it on keeps that (client/composer-keys.ts resolveSendKey).
export const keyboardSettings = defineSettings({
  id: "keyboard",
  scope: "device",
  version: 1,
  schema: z.object({
    sendKey: z.enum(["paseo", "enter", "mod-enter"]).optional(),
    enterSends: z.boolean().optional(),
  }),
});

// Phone push for new inbox items, chosen per host (the daemon sends the pushes): a master switch
// and the kinds of inbox item to push. A kind is the Multica notification type, with comments split
// by who wrote them. server/watch/push.ts maps a notification to its kind; a local connection's
// events map onto the same kinds (server/local-inbox.ts: a finished turn is a comment from an agent,
// a failed one a failed run), plus one of their own: an agent waiting on you (a permission or a
// question).
export const PUSH_KINDS = [
  { value: "mentioned", label: "Mentions", byDefault: true },
  { value: "agent_comment", label: "Comments from agents", byDefault: true },
  { value: "issue_assigned", label: "Assigned to me", byDefault: true },
  { value: "task_failed", label: "Failed runs", byDefault: true },
  { value: "agent_waiting", label: "Agents waiting on you", hint: "A permission to answer or a question (local connections)", byDefault: true },
  { value: "member_comment", label: "Comments from people", byDefault: false },
  { value: "status_changed", label: "Status changes", byDefault: false },
  { value: "other", label: "Everything else", byDefault: false },
] as const;

export type PushKind = (typeof PUSH_KINDS)[number]["value"];

const PUSH_KIND_VALUES = PUSH_KINDS.map((kind) => kind.value) as [PushKind, ...PushKind[]];
export const DEFAULT_PUSH_KINDS: PushKind[] = PUSH_KINDS.filter((kind) => kind.byDefault).map((kind) => kind.value);
export const ALL_PUSH_KINDS: PushKind[] = [...PUSH_KIND_VALUES];

const pushSchema = z.object({
  onlyNeedsMe: z.boolean().default(true),
  enabled: z.boolean().default(true),
  kinds: z.array(z.enum(PUSH_KIND_VALUES)).default(DEFAULT_PUSH_KINDS),
});

export type PushPrefs = z.infer<typeof pushSchema>;

// Version 1 had one mode: "action_required" (by severity, which Multica leaves at info for replies
// and mentions), "all" or "off". Action required becomes the new defaults, all becomes every kind.
// Version 2 had no "agent_waiting" (local connections): it is switched on, as it is by default.
export function migratePushSettings(values: unknown, fromVersion: number): PushPrefs {
  if (fromVersion === 2 || fromVersion === 3) {
    const parsed = pushSchema.safeParse(values);
    if (parsed.success && fromVersion === 3) return parsed.data;
    if (parsed.success) return { ...parsed.data, kinds: [...new Set([...parsed.data.kinds, ...NEW_IN_3])] };
  }
  const mode = fromVersion < 2 ? (values as { mode?: unknown } | null)?.mode : undefined;
  if (mode === "off") return { onlyNeedsMe: true, enabled: false, kinds: DEFAULT_PUSH_KINDS };
  if (mode === "all") return { onlyNeedsMe: true, enabled: true, kinds: ALL_PUSH_KINDS };
  return { onlyNeedsMe: true, enabled: true, kinds: DEFAULT_PUSH_KINDS };
}

const NEW_IN_3: PushKind[] = ["agent_waiting"];

export const pushSettings = defineSettings({
  id: "push",
  scope: "host",
  version: 4,
  schema: pushSchema,
  migrate: migratePushSettings,
});

// `multica issue search`. Without `includeClosed` (older clients, the parent and blocker pickers)
// closed tickets are included, as before. The fields after `matchSource` came with the Search screen
// (issue #61): optional, so a newer client still reads an older host's answers.
const searchHit = z.object({
  id: z.string(),
  identifier: z.string(),
  title: z.string(),
  statusCategory: z.string(),
  statusName: z.string(),
  // title, description or comment (the CLI's strongest matching field; "comment" for a number-only hit).
  matchSource: z.string().nullable(),
  number: z.number().optional(),
  // The matching text around the hit, when it matched a description or a comment.
  snippet: z.string().nullable().optional(),
  priority: z.string().optional(),
  projectId: z.string().nullable().optional(),
  projectName: z.string().nullable().optional(),
  assigneeName: z.string().nullable().optional(),
  assigneeEmoji: z.string().nullable().optional(),
  updatedAt: z.string().nullable().optional(),
});
export type SearchHit = z.infer<typeof searchHit>;

export const searchRpc = defineRpc({
  name: "multica.search",
  input: z.object({ query: z.string().min(1).max(200), includeClosed: z.boolean().optional(), limit: z.number().int().min(1).max(50).optional() }),
  output: z.array(searchHit),
});

// What the client needs to recognise this connection's tickets in text (issue #126): the web app's
// address (the CLI config's `app_url`; null on a local connection or when the config has none), the
// workspace's slug in that app's paths, and the ticket key prefixes in use ("LUM" for LUM-12).
// Never the token or the server URL.
export const linkScopeRpc = defineRpc({
  name: "multica.links.scope",
  input: z.object({}),
  output: z.object({ appUrl: z.string().nullable(), workspaceSlug: z.string().nullable(), prefixes: z.array(z.string()) }),
});

// The inbox's tabs. Not the filters (issue #138), which narrow whichever tab is shown.
export const INBOX_TABS = ["inbox", "snoozed", "archived"] as const;

export const INBOX_BULK_ACTIONS = [
  { action: "read_all", label: "Mark all as read" },
  { action: "archive_read", label: "Archive all read" },
  { action: "archive_completed", label: "Archive completed" },
  { action: "archive_all", label: "Archive all" },
] as const;

// One row per ticket; the ticket's newest notification supplies the actor, text and time.
const inboxEvent = z.object({
  notificationId: z.string(),
  // The comment the notification points at, for comments and mentions.
  commentId: z.string().nullable(),
  at: z.string(),
  read: z.boolean(),
  kind: z.string(),
  // The comment body for comments, otherwise a phrase for the notification type.
  preview: z.string(),
  // `id` (issue #138, for the From filter): the agent's or member's id, null when the notification
  // names none (a local connection's GitHub rows). Optional, so a newer client reads an older host.
  actor: z.object({ name: z.string(), kind: z.enum(["agent", "member"]), emoji: z.string().nullable(), id: z.string().nullable().optional() }),
  end: z.string().optional(),
});

const inboxEntry = inboxEvent.extend({
  issueId: z.string(),
  identifier: z.string(),
  title: z.string(),
  // Absent on older hosts. A ticket can be unread even when its newest event is read.
  newestRead: z.boolean().optional(),
  otherUnread: z.array(inboxEvent).optional(),
  omittedUnread: z.boolean().optional(),
  assignedToMe: z.boolean().optional(),
  status: z.object({ name: z.string(), category: z.string() }).nullable(),
  // The ticket's fields the filters read (issue #138), from the host's ticket copy: no call per row.
  project: z.object({ id: z.string(), name: z.string() }).nullable().optional(),
  labels: z.array(z.object({ name: z.string(), color: z.string() })).optional(),
  assignee: z.object({ kind: z.enum(["agent", "member"]), id: z.string(), name: z.string() }).nullable().optional(),
  priority: z.string().optional(),
  dueDate: z.string().nullable().optional(),
  // The agent run on the ticket, when one is queued or running.
  activity: z.object({ state: z.enum(ACTIVITY_STATES), agentId: z.string().optional(), agentName: z.string().optional() }).nullable(),
  // On the Snoozed tab: when the ticket comes back.
  snoozedUntil: z.string().optional(),
  // A local chat's row (issue #106: its agent asks a permission): it opens that chat, not a ticket.
  chatId: z.string().optional(),
});

export const inboxListRpc = defineRpc({
  name: "multica.inbox.list",
  input: z.object({ filter: z.enum(INBOX_TABS) }),
  output: z.array(inboxEntry),
});

export const inboxActionRpc = defineRpc({
  name: "multica.inbox.action",
  input: z.object({
    issueId: recordId,
    notificationId: recordId,
    action: z.enum(["read", "unread", "done", "unarchive", "snooze", "unsnooze"]),
    until: z.enum(["1h", "3h", "1d", "3d", "1w"]).nullable(),
    // A snooze's end as an RFC 3339 time (issue #151: worked out on the device, or picked). Wins over
    // `until`, which stays for hosts on an older plugin: they drop `at` and use the preset.
    at: z.string().max(40).optional(),
  }),
  output: z.object({ ok: z.boolean() }),
});

export const inboxBulkRpc = defineRpc({
  name: "multica.inbox.bulk",
  input: z.object({ action: z.enum(["read_all", "archive_read", "archive_completed", "archive_all"]) }),
  output: z.object({ ok: z.boolean() }),
});

// A bulk action over some rows only (issue #138: "Archive 12 matching" while the inbox is filtered).
// The client picks the rows by the action's rule; the host reads or archives each row's ticket, the
// way reading or archiving one notification does. A new name, so a host without it refuses instead
// of running the whole-inbox action.
export const inboxBulkRowsRpc = defineRpc({
  name: "multica.inbox.bulk-rows",
  input: z.object({
    action: z.enum(["read", "archive"]),
    rows: z.array(z.object({ issueId: recordId, notificationId: recordId })).min(1).max(200),
  }),
  output: z.object({ ok: z.boolean() }),
});

// Everything the inbox filters can offer on this connection (issue #138): the workspace's labels,
// projects, statuses, and the people and agents a notification can come from or a ticket be assigned
// to, so a filter (or a preset) can be built before a matching notification exists. From the lists
// the host already keeps (names once a minute, the label and status lists).
export const inboxFilterOptionsRpc = defineRpc({
  name: "multica.inbox.filter-options",
  input: z.object({}),
  output: z.object({
    labels: z.array(z.object({ name: z.string(), color: z.string() })),
    projects: z.array(z.object({ name: z.string() })),
    statuses: z.array(z.object({ name: z.string(), category: z.string() })),
    // This connection's own user, for "Me" (null where there is none: a local connection).
    me: z.object({ kind: z.enum(["agent", "member"]), id: z.string() }).nullable().optional(),
    // Who notifications can be from (a member by user id).
    actors: z.array(z.object({ kind: z.enum(["agent", "member"]), id: z.string(), name: z.string(), emoji: z.string().nullable() })),
    // Who tickets can be assigned to.
    assignees: z.array(z.object({ kind: z.enum(["agent", "member"]), id: z.string(), name: z.string(), emoji: z.string().nullable() })),
  }),
});
export type InboxFilterCatalog = z.infer<typeof inboxFilterOptionsRpc.output>;

export const inboxCountRpc = defineRpc({
  name: "multica.inbox.count",
  input: z.object({}),
  output: z.object({ unread: z.number() }),
});

export type InboxListEntry = z.infer<typeof inboxListRpc.output>[number];

export const usableAgentsRpc = defineRpc({
  name: "multica.agents.usable",
  input: z.object({}),
  output: z.array(agentChoice),
});

export const quickCreateRpc = defineRpc({
  name: "multica.issue.quick-create",
  input: z.object({ agentId: recordId, prompt: z.string().trim().min(1).max(4000), projectId: recordId.nullable() }),
  output: z.object({ ok: z.boolean() }),
});

export const createIssueRpc = defineRpc({
  name: "multica.issue.create",
  input: z.object({
    title: z.string().trim().min(1).max(500),
    description: z.string().max(20000),
    projectId: recordId.nullable(),
    // A workflow status key; the board's per-column + presets it. Omitted means Multica's default.
    status: statusKey.nullable().optional(),
    // An agent to assign at creation, and a priority; both omitted means Multica's defaults.
    assigneeId: agentChoiceId.nullable().optional(),
    priority: z.enum(["none", "urgent", "high", "medium", "low"]).nullable().optional(),
  }),
  output: z.object({ id: z.string(), identifier: z.string() }),
});

export const PRIORITIES = ["none", "urgent", "high", "medium", "low"] as const;

const calendarDay = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);

const issueChange = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("priority"), value: z.enum(PRIORITIES) }),
  z.object({ kind: z.literal("project"), projectId: recordId.nullable() }),
  z.object({ kind: z.literal("parent"), parentId: recordId.nullable() }),
  z.object({ kind: z.literal("dueDate"), value: calendarDay.nullable() }),
  z.object({ kind: z.literal("startDate"), value: calendarDay.nullable() }),
  z.object({ kind: z.literal("addLabel"), labelId: recordId }),
  z.object({ kind: z.literal("removeLabel"), labelId: recordId }),
  z.object({ kind: z.literal("addBlocker"), issueId: recordId }),
  z.object({ kind: z.literal("removeBlocker"), issueId: recordId }),
  z.object({ kind: z.literal("title"), value: z.string().trim().min(1).max(500) }),
  z.object({ kind: z.literal("description"), value: z.string().max(20000) }),
]);

export type IssueChange = z.infer<typeof issueChange>;

export const updateIssueRpc = defineRpc({
  name: "multica.issue.update",
  input: z.object({ issueId: recordId, change: issueChange }),
  output: z.object({ ok: z.boolean() }),
});

// Closes a local ticket by archiving its workspace (a local connection only; Paseo keeps a worktree
// with uncommitted changes). The ticket stays on the board as Done.
export const archiveIssueRpc = defineRpc({
  name: "multica.issue.archive",
  input: z.object({ issueId: recordId }),
  output: z.object({ ok: z.boolean() }),
});

export const labelsRpc = defineRpc({
  name: "multica.labels",
  input: z.object({}),
  output: z.array(z.object({ id: z.string(), name: z.string(), color: z.string() })),
});

// The ticket page's activity: system events from `issue timeline --activity-only` and every run on
// the ticket, oldest first. Active runs carry their latest step (the command being run).
const activityEvent = z.object({
  id: z.string(),
  action: z.string(),
  actorName: z.string(),
  actorIsAgent: z.boolean(),
  at: z.string(),
  text: z.string(),
});

const runEntry = z.object({
  id: z.string(),
  agentName: z.string(),
  status: z.string(),
  trigger: z.string(),
  createdAt: z.string(),
  startedAt: z.string().nullable(),
  completedAt: z.string().nullable(),
  tokens: z.number().nullable(),
  latestStep: z.string().nullable(),
  // The comment that started the run (or, for runs Multica merged several replies into, the newest
  // of them). Missing from older servers.
  triggerCommentId: z.string().nullish(),
  // A running run that can take added messages (Multica's `can_supplement`, a local agent whose
  // provider can steer its turn; issue #188). Missing: it can't.
  canSupplement: z.boolean().optional(),
});

const transcriptEntry = z.object({
  seq: z.number(),
  kind: z.enum(["text", "tool", "result"]),
  tool: z.string().nullable(),
  text: z.string(),
});

export type ActivityEvent = z.infer<typeof activityEvent>;
export type RunEntry = z.infer<typeof runEntry>;
export type TranscriptEntry = z.infer<typeof transcriptEntry>;

const permissionRequest = z.object({
  // The agent's encoded id, for permissionRespondRpc.
  agentId: z.string(),
  agentName: z.string(),
  requestId: z.string(),
  // What it asks, in a few words ("Run rm -rf build"), and more when the agent says more.
  title: z.string(),
  description: z.string().nullable(),
  at: z.string().nullable(),
});
export type PermissionRequestView = z.infer<typeof permissionRequest>;

export const ticketActivityRpc = defineRpc({
  name: "multica.ticket.activity",
  input: z.object({ issueId: recordId }),
  output: z.object({
    events: z.array(activityEvent),
    runs: z.array(runEntry),
    children: z.array(z.object({ id: z.string(), identifier: z.string(), title: z.string(), statusCategory: z.string(), statusName: z.string() })),
    // Whether Stop can work here, and why not. Missing (older servers, Multica): it can.
    stop: z.object({ available: z.boolean(), reason: z.string().nullable() }).optional(),
    // Local connections (issue #90): permissions the ticket's agents are waiting on. Missing: none.
    permissions: z.array(permissionRequest).optional(),
  }),
});

// Allow or deny a permission a local ticket's agent is waiting on (issue #90). Multica has none.
export const permissionRespondRpc = defineRpc({
  name: "multica.permission.respond",
  input: z.object({ issueId: recordId, agentId: recordId, requestId: z.string().min(1).max(200), allow: z.boolean() }),
  output: z.object({ ok: z.boolean() }),
});

export const runTranscriptRpc = defineRpc({
  name: "multica.run.transcript",
  input: z.object({ issueId: recordId, runId: recordId }),
  output: z.array(transcriptEntry),
});

export const cancelRunRpc = defineRpc({
  name: "multica.run.cancel",
  input: z.object({ issueId: recordId, runId: recordId }),
  output: z.object({ ok: z.boolean() }),
});

// A comment of yours still waiting behind a run (issue #188), on the host in one call:
// - "steer": into the running turn (the up arrow). Multica has no way to move a posted comment, so
//   the host cancels the comment's queued run, posts the same text with `--steer <run>` and deletes
//   the original (server/queued-comment.ts); a local connection promotes the queued message.
// - "withdraw": taken back so the agent never gets it (Cancel, and Edit, which puts `content` back
//   in the comment box).
// `runId` is the queued run the client saw. `outcome` says what happened: steered, queued,
// coalesced, deferred, blocked (what Multica reported for the moved comment), withdrawn, or nothing
// changed because the run ahead ended (ended), the comment's run already started (started), the run
// can't take added messages (unsupported) or the comment isn't waiting any more (gone).
// `commentId`: the comment in the thread afterwards (the moved copy on Multica).
export const queuedOutcomes = ["steered", "queued", "coalesced", "deferred", "blocked", "withdrawn", "ended", "started", "unsupported", "gone"] as const;
export type QueuedOutcome = (typeof queuedOutcomes)[number];

export const queuedCommentRpc = defineRpc({
  name: "multica.comment.queued",
  input: z.object({ issueId: recordId, commentId: recordId, runId: recordId, action: z.enum(["steer", "withdraw"]) }),
  output: z.object({
    outcome: z.enum(queuedOutcomes),
    agentName: z.string(),
    commentId: z.string().nullable(),
    // Withdrawn: the text and where it was, for Edit and Undo.
    content: z.string().nullable(),
    parentId: z.string().nullable(),
  }),
});

// Live updates: the server's watcher (and its mutation handlers) push the topics that changed;
// clients turn them into query invalidations. Topics: "inbox", "runs", "issues", "issue:<id>".
// `error` is set while the watcher's polls fail and cleared (null) when they recover.
export const liveSubscription = defineSubscription({
  name: "multica.live",
  input: z.object(connectionField),
  // `stream`: whether Multica's event stream to this host is up (issue #134); screens poll less while it is.
  event: z.object({ topics: z.array(z.string()), error: z.string().nullable().optional(), stream: z.boolean().optional() }),
});

// --- Chat (issue #100): chats with an agent, outside any ticket -------------------------------------
// Multica's own chats on a Multica connection; on a local (Paseo) connection (issue #106) a chat is a
// background Paseo agent the plugin started, which is never a ticket. A connection without chats
// answers `supported: false` (with the reason), so the client hides Chat for it. Live topics:
// "chats" (the list or an unread count changed) and "chat:<id>".

const chatSummary = z.object({
  id: z.string(),
  agentId: z.string(),
  agentName: z.string(),
  agentEmoji: z.string().optional(),
  title: z.string(),
  archived: z.boolean(),
  // Agent messages since you last read the chat.
  unread: z.number(),
  lastMessage: z.object({ fromAgent: z.boolean(), text: z.string(), at: z.string(), failed: z.boolean() }).nullable(),
  updatedAt: z.string(),
  // The agent has a turn in flight (queued or running).
  replying: z.boolean(),
  // Local connections (issue #106): the project the chat's agent runs in (its encoded id and name),
  // null for the plugin's scratch folder. Missing on Multica.
  projectId: z.string().nullable().optional(),
  projectName: z.string().nullable().optional(),
});
export type ChatSummary = z.infer<typeof chatSummary>;

export const chatsRpc = defineRpc({
  name: "multica.chats",
  input: z.object({ archived: z.boolean().optional() }),
  output: z.object({ supported: z.boolean(), reason: z.string().nullable(), chats: z.array(chatSummary) }),
});

const chatMessage = z.object({
  files: z.array(attachment).optional(),
  id: z.string(),
  fromAgent: z.boolean(),
  content: z.string(),
  at: z.string(),
  // A failed turn's message says why.
  failure: z.string().nullable(),
  // How long the agent took, on its replies.
  elapsedMs: z.number().nullable(),
  // Waiting behind the turn in flight: Multica runs it as a turn of its own after that one.
  queued: z.boolean(),
});
export type ChatMessage = z.infer<typeof chatMessage>;

const chatOutput = z.object({
  chat: chatSummary,
  messages: z.array(chatMessage),
  // The agent's turn in flight, if any: queued (not picked up yet) or running.
  turn: z.object({ id: z.string(), state: z.enum(["queued", "running"]), since: z.string() }).nullable(),
  // Local connections (issue #106): whether Stop can end the turn in flight (and why not), and
  // the permissions the agent is waiting on, answered with permissionRespondRpc under the chat's
  // inbox id (chatInboxId). Missing on Multica, which has neither for chats.
  stop: z.object({ available: z.boolean(), reason: z.string().nullable() }).optional(),
  permissions: z.array(permissionRequest).optional(),
});

export const chatRpc = defineRpc({
  name: "multica.chat",
  input: z.object({ chatId: recordId }),
  output: chatOutput,
});

// A chat with its messages as changes since `since` (performance round 3); a host without it answers
// "Unknown plugin RPC" and the client asks chatRpc instead.
export const chatSinceRpc = defineRpc({
  name: "multica.chat.since",
  input: z.object({ chatId: recordId, since: z.string().nullable() }),
  output: z.object({ version: z.string(), rest: chatOutput.omit({ messages: true }), list: listDelta(chatMessage) }),
});

// The id a local chat's inbox row (a permission its agent asks for) and its permission answers go
// under: a chat isn't a ticket, so it has an id of its own beside the tickets'.
export const CHAT_INBOX_PREFIX = "chat-";
export const chatInboxId = (chatId: string) => `${CHAT_INBOX_PREFIX}${chatId}`;

export { NOTICE_INBOX_PREFIX, noticeInboxId, isNoticeId } from "./notice-id.ts";

// `agentId` on a local connection is an assignee choice ("provider/model", issue #106) and
// `projectId` the project it runs in (none: the plugin's scratch folder); Multica ignores it.
export const chatCreateRpc = defineRpc({
  name: "multica.chat.create",
  input: z.object({ agentId: agentChoiceId, projectId: recordId.nullable().optional() }),
  output: chatSummary,
});

// Like addCommentRpc: `clientId` is the outbox entry's id, sent to Multica as the message's
// idempotency key, so sending the same entry again never posts it twice.
export const chatSendRpc = defineRpc({
  name: "multica.chat.send",
  input: z.object({ chatId: recordId, content: z.string(), clientId: outboxId, retry: z.boolean().optional(), since: z.string().max(40).optional(), files: stagedIds.optional() }),
  output: z.object({ id: z.string(), queued: z.boolean(), replayed: z.boolean().optional() }),
});

export const chatReadRpc = defineRpc({
  name: "multica.chat.read",
  input: z.object({ chatId: recordId }),
  output: z.object({ ok: z.boolean() }),
});

export const chatArchiveRpc = defineRpc({
  name: "multica.chat.archive",
  input: z.object({ chatId: recordId, archived: z.boolean() }),
  output: z.object({ ok: z.boolean() }),
});

// Whether a composer's message could carry images (SWE-1658): null, or why not (a local ticket with
// no agent takes text notes; an agent whose provider refused images). Give a ticket (and the
// comment replied to) or a chat.
export const imageSupportRpc = defineRpc({
  name: "multica.attachment.support",
  input: z.object({ issueId: z.string().max(200).optional(), parentId: z.string().max(300).nullable().optional(), chatId: recordId.optional() }),
  output: z.object({ reason: z.string().nullable() }),
});

// A message Paseo refused for its images (local connections, SWE-1658): "edit" returns its text and
// images for the composer, "discard" drops it; either way it leaves the chat.
export const chatUnsentRpc = defineRpc({
  name: "multica.chat.unsent",
  input: z.object({ chatId: recordId, messageId: z.string().max(300), action: z.enum(["edit", "discard"]) }),
  output: z.object({ text: z.string(), files: z.array(stagedFile) }),
});

// Stops the agent's turn in flight (local connections, issue #106); messages queued behind it go on.
export const chatStopRpc = defineRpc({
  name: "multica.chat.stop",
  input: z.object({ chatId: recordId }),
  output: z.object({ ok: z.boolean() }),
});
