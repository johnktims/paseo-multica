import type { PluginRpcContract } from "@getpaseo/plugin";
import type { PluginServerContext } from "@getpaseo/plugin/server";
import type { ZodType } from "zod";
import { withConnection } from "./server/connection";
import { connections } from "./server/connections";
import { getJobSteps, getStepLog } from "./server/jobs";
import { getTicketPrs } from "./server/prs";
import { getPrList } from "./server/pr-list";
import { getFileLines, getPrOptions, getPrPage, previewPrOp, runPrOp } from "./server/pr-review";
import { listWorkspaces, cancelRun, getRunTranscript, getTicketActivity, listLabels, updateIssue, createIssue, getUsableAgents, quickCreate, getInboxCount, getInboxList, runInboxAction, runInboxBulk, searchIssues, addComment, assignIssue, listStatuses, setStatus, whoami, getAgents, getComments, getIssue, getIssues, getPins, getTree, setPin } from "./server/handlers";
import { getRunWorkDirs, getTicketWorkDir } from "./server/workdirs";
import { commandHandlers } from "./server/command-handlers";
import { startLive } from "./server/watch/live";
import { pushHook } from "./server/watch/notify";
import { connectionsRpc, workspacesRpc, cancelRunRpc, runTranscriptRpc, ticketActivityRpc, labelsRpc, updateIssueRpc, createIssueRpc, quickCreateRpc, usableAgentsRpc, inboxActionRpc, inboxCountRpc, inboxBulkRpc, inboxListRpc, searchRpc, jobStepsRpc, stepLogRpc, prFileLinesRpc, prListRpc, prOpPreviewRpc, prOpRunRpc, prOptionsRpc, prPageRpc, ticketPrsRpc, ticketWorkDirRpc, runWorkDirsRpc, addCommentRpc, agentsRpc, assignRpc, setStatusRpc, statusesRpc, whoamiRpc, commentsRpc, issueRpc, issuesRpc, pinsRpc, setPinRpc, treeRpc } from "./shared/contracts";

export default function contribute(server: PluginServerContext) {
  const all = connections(server);
  // Every RPC runs inside the connection its input names, so the CLI calls and API requests it
  // makes go to that Multica instance.
  type Handler<I extends ZodType, O extends ZodType> = Parameters<typeof server.handle<I, O>>[1];
  const handle = <I extends ZodType, O extends ZodType>(contract: PluginRpcContract<I, O>, handler: Handler<I, O>) =>
    server.handle(contract, async (input, context) => withConnection(await all.resolve((input as { connection?: string | null }).connection), () => handler(input, context)));
  server.handle(connectionsRpc, async () => (await all.list()).map(({ id, label }) => ({ id, label })));
  handle(workspacesRpc, listWorkspaces);
  handle(treeRpc, getTree);
  handle(issuesRpc, getIssues);
  handle(issueRpc, getIssue);
  handle(agentsRpc, getAgents);
  handle(commentsRpc, getComments);
  handle(addCommentRpc, addComment);
  handle(pinsRpc, getPins);
  handle(setPinRpc, setPin);
  handle(assignRpc, assignIssue);
  handle(whoamiRpc, whoami);
  handle(statusesRpc, listStatuses);
  handle(setStatusRpc, setStatus);
  handle(ticketPrsRpc, getTicketPrs);
  const commands = commandHandlers(server, { resolve: (id) => all.resolve(id) });
  handle(ticketWorkDirRpc, async (input) => ({ ...(await getTicketWorkDir(input)), commands: await commands.allowed() }));
  handle(runWorkDirsRpc, (input) => getRunWorkDirs(input));
  handle(prPageRpc, getPrPage);
  handle(prFileLinesRpc, getFileLines);
  handle(prOptionsRpc, getPrOptions);
  handle(prOpPreviewRpc, previewPrOp);
  handle(prOpRunRpc, runPrOp);
  handle(prListRpc, getPrList);
  handle(jobStepsRpc, getJobSteps);
  handle(searchRpc, searchIssues);
  handle(inboxListRpc, getInboxList);
  handle(inboxActionRpc, runInboxAction);
  handle(inboxBulkRpc, runInboxBulk);
  handle(inboxCountRpc, getInboxCount);
  handle(stepLogRpc, getStepLog);
  handle(usableAgentsRpc, getUsableAgents);
  handle(quickCreateRpc, quickCreate);
  handle(createIssueRpc, createIssue);
  handle(updateIssueRpc, updateIssue);
  handle(labelsRpc, listLabels);
  handle(ticketActivityRpc, getTicketActivity);
  handle(runTranscriptRpc, getRunTranscript);
  handle(cancelRunRpc, cancelRun);
  const stopLive = startLive(server, all, [pushHook(server)]);
  return () => {
    stopLive();
    commands.stop();
  };
}
