import { getCommentPage, getCommentReplies } from "./handlers.ts";
import { downloadAttachment } from "./api.ts";
import { attachmentRpc, attachmentStageRpc } from "../shared/contracts.ts";
import { readStaged, stageFile } from "./uploads.ts";
import { listPresets, putInboxPresets } from "./inbox-presets.ts";
import type { PluginRpcContract } from "@getpaseo/plugin";
import type { PluginServerContext } from "@getpaseo/plugin/server";
import type { ZodType } from "zod";
import type { output as ZodOutput } from "zod";
import type { Backend } from "./backend.ts";
import { backendFor } from "./backends.ts";
import { connectionKey, currentConnection, withConnection } from "./connection.ts";
import { defaultWorkspaceName } from "./default-name.ts";
import { answerObject, DeltaCache } from "../shared/issues-delta.ts";
import { connections } from "./connections.ts";
import { getJobSteps, getStepLog } from "./jobs.ts";
import { getFileLines, getPrOptions, getPrPage, previewPrOp, runPrOp } from "./pr-review.ts";
import { listWorkspaces } from "./handlers.ts";
import { localPaseo, NO_LOCAL_API } from "./paseo-api.ts";
import { commandHandlers } from "./command-handlers.ts";
import { startLive } from "./watch/live.ts";
import { pushHook, pushSender } from "./watch/notify.ts";
import { localPushHooks } from "./watch/local-push.ts";
import { runMultica } from "./cli.ts";
import { jsonBytes, perfEnabled, perfSpan } from "./perf.ts";
import { registerAgentTools } from "./agent-tools.ts";
import { registerPluginUpdate } from "./plugin-update-handlers.ts";
import { DEFAULT_CONNECTION_ID } from "../shared/contracts.ts";
import { chatArchiveRpc, chatCreateRpc, chatReadRpc, chatRpc, chatSendRpc, chatsRpc, chatStopRpc, chatUnsentRpc, imageSupportRpc } from "../shared/contracts.ts";
import { permissionRespondRpc, archiveIssueRpc, connectionsRpc, localSupportRpc, workspacesRpc, cancelRunRpc, queuedCommentRpc, runTranscriptRpc, ticketActivityRpc, labelsRpc, updateIssueRpc, createIssueRpc, quickCreateRpc, usableAgentsRpc, inboxActionRpc, inboxCountRpc, inboxBulkRpc, inboxBulkRowsRpc, inboxFilterOptionsRpc, inboxListRpc, inboxPresetsRpc, inboxPresetsPutRpc, searchRpc, linkScopeRpc, jobStepsRpc, stepLogRpc, prFileLinesRpc, prListRpc, prOpPreviewRpc, prOpRunRpc, prOptionsRpc, prPageRpc, ticketPrsRpc, ticketWorkDirRpc, runWorkDirsRpc, addCommentRpc, agentsRpc, assignRpc, setStatusRpc, statusesRpc, whoamiRpc, commentsRpc, commentPageRpc, commentRepliesRpc, issueRpc, issuesRpc, issuesSinceRpc, commentsSinceRpc, chatSinceRpc, pinsRpc, setPinRpc, treeRpc } from "../shared/contracts.ts";
// What each list of tickets last answered with, for issuesSinceRpc (performance round 3).
// Versions of the long lists, for the *.since RPCs (performance round 3): each kind its own, so
// many open chats never push a board's list out.
const issueDeltas = new DeltaCache();
const commentDeltas = new DeltaCache();
const chatDeltas = new DeltaCache();

// Everything the plugin's server entry registers (index.server.ts), importable by the tests.
export function contribute(host: PluginServerContext) {
  const server = perfEnabled ? instrumented(host) : host;
  const all = connections(server);
  // Every RPC runs inside the connection its input names, so the CLI calls and API requests it
  // makes go to that Multica instance.
  type Handler<I extends ZodType, O extends ZodType> = Parameters<typeof server.handle<I, O>>[1];
  const handle = <I extends ZodType, O extends ZodType>(contract: PluginRpcContract<I, O>, handler: Handler<I, O>) =>
    server.handle(contract, async (input, context) => withConnection(await all.resolve((input as { connection?: string | null }).connection, context.paseo), () => handler(input, context)));
  // Ticket RPCs go to the connection's backend: the multica CLI, or this host's Paseo for a local
  // connection (server/backend.ts).
  const route = <I extends ZodType, O extends ZodType>(contract: PluginRpcContract<I, O>, call: (backend: Backend, input: ZodOutput<I>) => ReturnType<Handler<I, O>>) =>
    server.handle(contract, async (input, context) => {
      const connection = await all.resolve((input as { connection?: string | null }).connection, context.paseo);
      return withConnection(connection, () => call(backendFor(connection, context.paseo), input));
    });
  // Inbox presets (issue #138) belong to the host, not to one of its connections.
  server.handle(inboxPresetsRpc, () => listPresets());
  server.handle(inboxPresetsPutRpc, ({ presets }) => putInboxPresets(presets));
  // The plugin's version on this host and updating it (issue #189), also host-wide.
  registerPluginUpdate(server);
  // The default connection is named by the user, else after its workspace ("Lumen"), else "Default".
  server.handle(connectionsRpc, async (_input, context) => {
    const [list, custom] = await Promise.all([all.list(context.paseo), (all.defaultLabel?.() ?? null)]);
    return Promise.all(
      list.map(async ({ id, label, type }) => ({
        id,
        label: id !== DEFAULT_CONNECTION_ID ? label : custom ?? (type === "paseo" ? label : (await defaultWorkspaceName()) ?? label),
        local: type === "paseo",
      })),
    );
  });
  server.handle(localSupportRpc, async (_input, context) => {
    // The agent tools and local pushes register on these hooks (agent-tools.ts, watch/local-push.ts).
    const hooks = typeof server.addHook === "function";
    const api = localPaseo(context.paseo);
    if (!api) return { available: false, reason: NO_LOCAL_API, hooks };
    try {
      await api.workspaces.list({ page: { limit: 1 } });
      return { available: true, reason: null, hooks };
    } catch (error) {
      return { available: false, reason: `This host's Paseo didn't list its workspaces: ${(error as Error).message}`, hooks };
    }
  });
  // A local connection's files are the images sent from here (SWE-1658), kept on this host.
  handle(attachmentRpc, async ({ attachmentId }) => (currentConnection().type === "paseo" ? (await readStaged(attachmentId)).bytes as Uint8Array<ArrayBuffer> : downloadAttachment(attachmentId)));
  // An image picked in a composer, kept on this host until its message is sent (SWE-1658).
  handle(attachmentStageRpc, (input) => stageFile(input));
  handle(workspacesRpc, listWorkspaces);
  route(treeRpc, (backend, input) => backend.tree(input));
  route(issuesRpc, (backend, input) => backend.issues(input));
  // Performance round 3: the same list as changes since the client's version (shared/issues-delta.ts).
  route(issuesSinceRpc, async (backend, input) => issueDeltas.answer(`${connectionKey()}#${input.projectIds === null ? "*" : [...input.projectIds].sort().join(",")}`, await backend.issues({ projectIds: input.projectIds }), input.since));
  route(issueRpc, (backend, input) => backend.issue(input));
  route(agentsRpc, (backend, input) => backend.agents(input));
  route(commentsRpc, (backend, input) => backend.comments(input));
  route(commentPageRpc, (backend, input) => currentConnection().type === "paseo" ? backend.comments({ issueId: input.issueId }) : getCommentPage(input));
  route(commentRepliesRpc, (_backend, input) => currentConnection().type === "paseo" ? Promise.resolve({ replies: [] }) : getCommentReplies(input));
  route(commentsSinceRpc, async (backend, input) => answerObject(commentDeltas, `${connectionKey()}#${input.issueId}`, await backend.comments({ issueId: input.issueId }), "threads", input.since, (thread) => thread.root.id));
  route(addCommentRpc, (backend, input) => backend.addComment(input));
  route(pinsRpc, (backend, input) => backend.pins(input));
  route(setPinRpc, (backend, input) => backend.setPin(input));
  route(assignRpc, (backend, input) => backend.assign(input));
  route(whoamiRpc, (backend, input) => backend.whoami(input));
  route(statusesRpc, (backend, input) => backend.statuses(input));
  route(setStatusRpc, (backend, input) => backend.setStatus(input));
  route(ticketPrsRpc, (backend, input) => backend.ticketPrs(input));
  const commands = commandHandlers(server, { resolve: (id, paseo) => all.resolve(id, paseo), backendFor });
  route(ticketWorkDirRpc, async (backend, input) => ({ ...(await backend.ticketWorkDir(input)), commands: await commands.allowed() }));
  route(runWorkDirsRpc, (backend, input) => backend.runWorkDirs(input));
  handle(prPageRpc, getPrPage);
  handle(prFileLinesRpc, getFileLines);
  handle(prOptionsRpc, getPrOptions);
  handle(prOpPreviewRpc, previewPrOp);
  handle(prOpRunRpc, runPrOp);
  route(prListRpc, (backend, input) => backend.prList(input));
  handle(jobStepsRpc, getJobSteps);
  route(searchRpc, (backend, input) => backend.search(input));
  route(linkScopeRpc, (backend, input) => backend.linkScope(input));
  route(inboxListRpc, (backend, input) => backend.inboxList(input));
  route(inboxActionRpc, (backend, input) => backend.inboxAction(input));
  route(inboxBulkRpc, (backend, input) => backend.inboxBulk(input));
  route(inboxBulkRowsRpc, (backend, input) => backend.inboxBulkRows(input));
  route(inboxFilterOptionsRpc, (backend, input) => backend.inboxFilterOptions(input));
  route(inboxCountRpc, (backend, input) => backend.inboxCount(input));
  handle(stepLogRpc, getStepLog);
  route(usableAgentsRpc, (backend, input) => backend.usableAgents(input));
  route(quickCreateRpc, (backend, input) => backend.quickCreate(input));
  route(createIssueRpc, (backend, input) => backend.createIssue(input));
  route(updateIssueRpc, (backend, input) => backend.updateIssue(input));
  route(labelsRpc, (backend, input) => backend.labels(input));
  route(ticketActivityRpc, (backend, input) => backend.ticketActivity(input));
  route(runTranscriptRpc, (backend, input) => backend.runTranscript(input));
  route(cancelRunRpc, (backend, input) => backend.cancelRun(input));
  route(queuedCommentRpc, (backend, input) => backend.queuedComment(input));
  route(archiveIssueRpc, (backend, input) => backend.archiveIssue(input));
  route(permissionRespondRpc, (backend, input) => backend.respondPermission(input));
  route(chatsRpc, (backend, input) => backend.chats(input));
  route(chatRpc, (backend, input) => backend.chat(input));
  route(chatSinceRpc, async (backend, input) => answerObject(chatDeltas, `${connectionKey()}#${input.chatId}`, await backend.chat({ chatId: input.chatId }), "messages", input.since));
  route(chatCreateRpc, (backend, input) => backend.chatCreate(input));
  route(chatSendRpc, (backend, input) => backend.chatSend(input));
  route(chatReadRpc, (backend, input) => backend.chatRead(input));
  route(chatArchiveRpc, (backend, input) => backend.chatArchive(input));
  route(chatStopRpc, (backend, input) => backend.chatStop(input));
  route(chatUnsentRpc, (backend, input) => backend.chatUnsent(input));
  route(imageSupportRpc, (backend, input) => backend.imageSupport(input));
  const stopTools = registerAgentTools(server, all);
  const sender = pushSender(server);
  const stopLive = startLive(server, all, [pushHook(server, runMultica, sender)]);
  const stopLocalPush = localPushHooks(server, all, sender);
  return () => {
    stopLive();
    stopLocalPush();
    stopTools();
    commands.stop();
  };
}

// With PASEO_MULTICA_PERF set (server/perf.ts), every RPC is a span: its time, the processes and
// requests it made and the size of its reply. Subscriptions (an `event` contract) are left as they are.
function instrumented(host: PluginServerContext): PluginServerContext {
  const handle = ((contract: { name: string; output?: unknown }, handler: (input: unknown, context: unknown) => Promise<unknown>) =>
    host.handle(contract as never, (contract.output ? (input: unknown, context: unknown) => perfSpan(`rpc ${contract.name}`, () => handler(input, context), jsonBytes) : handler) as never)) as PluginServerContext["handle"];
  return new Proxy(host, { get: (target, key, receiver) => (key === "handle" ? handle : Reflect.get(target, key, receiver)) });
}
