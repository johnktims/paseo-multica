// Agent tools for a local (Paseo) connection (issue #89): what agents on a Multica server do with
// the `multica` CLI, done through the plugin instead. Offered to agents working in a workspace on a
// host that shows a local connection (a saved one, or the default on a host without Multica):
//   multica_set_status    set the ticket's status ("auto" goes back to the derived one)
//   multica_add_note      add a note to the ticket, shown as a comment by the agent
//   multica_create_ticket create a draft ticket in the same project
// Each runs the local backend's own write, so the board and other clients hear of it the same way.
import { defineAgentTool, type AgentToolDefinition, type PluginServerContext } from "@getpaseo/plugin/server";
import { z } from "zod";
import { isLocalConnection, PRIORITIES, type Connection } from "../shared/contracts.ts";
import { withConnection } from "./connection.ts";
import type { Connections } from "./connections.ts";
import { localPaseo } from "./paseo-api.ts";
import { paseoBackend } from "./paseo-backend.ts";
import { encodeId, STATUSES } from "./paseo-model.ts";

const STATUS_KEYS = ["auto", ...STATUSES.map((status): string => status.key)] as [string, ...string[]];

export interface ToolAgent {
  id: string;
  workspaceId: string | null;
  provider: string;
}

type Result = { text: string; isError?: boolean };

// The tools for one agent, bound to its workspace and the local connection. Exported for tests.
export function localTools(paseo: unknown, connection: Connection, agent: ToolAgent & { workspaceId: string }): AgentToolDefinition[] {
  const api = localPaseo(paseo);
  const run = async (work: () => Promise<string>): Promise<Result> => {
    if (!api) return { text: "This host's Paseo doesn't let the plugin read its workspaces", isError: true };
    try {
      return { text: await withConnection(connection, work) };
    } catch (error) {
      return { text: (error as Error).message, isError: true };
    }
  };
  const backend = () => paseoBackend(api!);
  const ticket = encodeId(agent.workspaceId);
  return [
    defineAgentTool({
      name: "multica_set_status",
      title: "Set ticket status",
      description:
        "Set the status of the ticket you are working on (this workspace) on the ticket board: backlog, todo, in_progress, in_review, blocked, done or cancelled. Use in_review when your work is ready for review. \"auto\" goes back to the status derived from your activity.",
      input: z.object({ status: z.enum(STATUS_KEYS) }),
      execute: ({ status }) =>
        run(async () => {
          await backend().setStatus({ issueId: ticket, status });
          return status === "auto" ? "The ticket's status follows your activity again." : `Set the ticket to ${STATUSES.find((item) => item.key === status)!.name}.`;
        }),
    }),
    defineAgentTool({
      name: "multica_add_note",
      title: "Add a note to the ticket",
      description: "Add a note to the ticket you are working on (this workspace). It shows in the ticket's activity as a comment from you. Use it for decisions, findings or questions the reader should see.",
      input: z.object({ text: z.string().trim().min(1).max(20_000) }),
      execute: ({ text }) =>
        run(async () => {
          const local = backend();
          const choice = (await local.usableAgents({})).find((item) => item.id === agent.provider || item.id.startsWith(`${agent.provider}/`));
          const name = choice?.group ?? choice?.name ?? agent.provider;
          await local.addNoteFrom(agent.workspaceId, text, name);
          return "Added the note to the ticket.";
        }),
    }),
    defineAgentTool({
      name: "multica_create_ticket",
      title: "Create a ticket",
      description: "Create a new ticket in the same project as the one you are working on, as a draft in Todo with no agent assigned. Use it for follow-up work you found but should not do now.",
      input: z.object({ title: z.string().trim().min(1).max(500), description: z.string().max(20_000).optional(), priority: z.enum(PRIORITIES).optional() }),
      execute: ({ title, description, priority }) =>
        run(async () => {
          const local = backend();
          const current = await local.issue({ id: ticket });
          const created = await local.createIssue({ title, description: description ?? "", projectId: current.projectId, status: "todo", assigneeId: null, priority: priority ?? null });
          return `Created ${created.identifier}.`;
        }),
    }),
  ];
}

// Adds the tools when an agent opens in a workspace on a host that shows a local connection. On a
// Paseo without lifecycle hooks there are none.
export function registerAgentTools(server: Partial<Pick<PluginServerContext, "addHook">>, all: Pick<Connections, "list">): () => void {
  if (typeof server.addHook !== "function") return () => {};
  return server.addHook("agent.open.before", async ({ request }, context) => {
    if (!request.workspaceId || request.background) return;
    const local = (await all.list(context.paseo).catch(() => [] as Connection[])).find(isLocalConnection);
    if (!local) return;
    const tools = localTools(context.paseo, local, { id: request.agentId, workspaceId: request.workspaceId, provider: request.provider });
    return { ...request, tools: [...request.tools, ...tools] };
  });
}
