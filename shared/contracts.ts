import { defineRpc } from "@getpaseo/plugin";
import { z } from "zod";

const projectSummary = z.object({
  id: z.string(),
  title: z.string(),
  issueCount: z.number(),
  lastActivityAt: z.string().nullable(),
});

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

const issueCard = z.object({
  id: z.string(),
  identifier: z.string(),
  title: z.string(),
  statusCategory: z.string(),
  statusName: z.string(),
  statusKey: z.string(),
  priority: z.string(),
  assigneeName: z.string().nullable(),
  assigneeId: z.string().nullable(),
  assigneeType: z.string().nullable(),
  creatorId: z.string().nullable(),
  blockedCount: z.number(),
  projectId: z.string().nullable(),
  lastActivityAt: z.string().nullable(),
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
});

const agentSummary = z.object({
  id: z.string(),
  name: z.string(),
  runtimeOnline: z.boolean(),
  working: z.boolean(),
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
  input: z.object({ projectIds: z.array(z.string()).nullable() }),
  output: z.array(issueCard),
});

export const issueRpc = defineRpc({
  name: "multica.issue",
  input: z.object({ id: z.string() }),
  output: issueCard.extend({
    description: z.string(),
    runs: z.array(run),
    agents: z.array(z.object({ id: z.string(), name: z.string() })),
  }),
});

export const agentsRpc = defineRpc({
  name: "multica.agents",
  input: z.object({}),
  output: z.array(agentSummary),
});

const comment = z.object({
  id: z.string(),
  authorName: z.string(),
  authorIsAgent: z.boolean(),
  content: z.string(),
  createdAt: z.string(),
});

const thread = z.object({ root: comment, replies: z.array(comment) });

export type Comment = z.infer<typeof comment>;
export type Thread = z.infer<typeof thread>;

export const commentsRpc = defineRpc({
  name: "multica.comments",
  input: z.object({ issueId: z.string() }),
  output: z.object({
    threads: z.array(thread),
    workingAgents: z.array(z.string()),
    agents: z.array(z.object({ id: z.string(), name: z.string() })),
  }),
});

export const addCommentRpc = defineRpc({
  name: "multica.comment.add",
  input: z.object({ issueId: z.string(), content: z.string(), parentId: z.string().nullable() }),
  output: z.object({ id: z.string() }),
});

export const pinsRpc = defineRpc({
  name: "multica.pins",
  input: z.object({}),
  output: z.object({ projectIds: z.array(z.string()) }),
});

export const setPinRpc = defineRpc({
  name: "multica.pin.set",
  input: z.object({ projectId: z.string(), pinned: z.boolean() }),
  output: z.object({ projectIds: z.array(z.string()) }),
});

export const assignRpc = defineRpc({
  name: "multica.issue.assign",
  input: z.object({ issueId: z.string(), agentId: z.string().nullable() }),
  output: z.object({ assigneeName: z.string().nullable() }),
});

export const whoamiRpc = defineRpc({
  name: "multica.whoami",
  input: z.object({}),
  output: z.object({ userId: z.string(), agentIds: z.array(z.string()) }),
});

export const statusesRpc = defineRpc({
  name: "multica.statuses",
  input: z.object({ projectId: z.string().nullable() }),
  output: z.array(z.object({ key: z.string(), name: z.string(), category: z.string(), position: z.number() })),
});

export const setStatusRpc = defineRpc({
  name: "multica.issue.status",
  input: z.object({ issueId: z.string(), status: z.string() }),
  output: z.object({ ok: z.boolean() }),
});
