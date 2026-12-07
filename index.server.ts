import type { PluginServerContext } from "@getpaseo/plugin/server";
import { getJobSteps, getStepLog } from "./server/jobs";
import { getPrDetail, getTicketPrs, previewPrAction, runPrAction } from "./server/prs";
import { listLabels, updateIssue, createIssue, getUsableAgents, quickCreate, getInboxCount, getInboxQueue, getInboxList, runInboxAction, searchIssues, addComment, assignIssue, listStatuses, setStatus, whoami, getAgents, getComments, getIssue, getIssues, getPins, getTree, setPin } from "./server/handlers";
import { startLive } from "./server/watch/live";
import { labelsRpc, updateIssueRpc, createIssueRpc, quickCreateRpc, usableAgentsRpc, inboxActionRpc, inboxCountRpc, inboxQueueRpc, inboxListRpc, searchRpc, jobStepsRpc, stepLogRpc, prActRpc, prDetailRpc, prPreviewRpc, ticketPrsRpc, addCommentRpc, agentsRpc, assignRpc, setStatusRpc, statusesRpc, whoamiRpc, commentsRpc, issueRpc, issuesRpc, pinsRpc, setPinRpc, treeRpc } from "./shared/contracts";

export default function contribute(server: PluginServerContext) {
  server.handle(treeRpc, getTree);
  server.handle(issuesRpc, getIssues);
  server.handle(issueRpc, getIssue);
  server.handle(agentsRpc, getAgents);
  server.handle(commentsRpc, getComments);
  server.handle(addCommentRpc, addComment);
  server.handle(pinsRpc, getPins);
  server.handle(setPinRpc, setPin);
  server.handle(assignRpc, assignIssue);
  server.handle(whoamiRpc, whoami);
  server.handle(statusesRpc, listStatuses);
  server.handle(setStatusRpc, setStatus);
  server.handle(ticketPrsRpc, getTicketPrs);
  server.handle(prDetailRpc, getPrDetail);
  server.handle(prPreviewRpc, previewPrAction);
  server.handle(prActRpc, runPrAction);
  server.handle(jobStepsRpc, getJobSteps);
  server.handle(searchRpc, searchIssues);
  server.handle(inboxQueueRpc, getInboxQueue);
  server.handle(inboxListRpc, getInboxList);
  server.handle(inboxActionRpc, runInboxAction);
  server.handle(inboxCountRpc, getInboxCount);
  server.handle(stepLogRpc, getStepLog);
  server.handle(usableAgentsRpc, getUsableAgents);
  server.handle(quickCreateRpc, quickCreate);
  server.handle(createIssueRpc, createIssue);
  server.handle(updateIssueRpc, updateIssue);
  server.handle(labelsRpc, listLabels);
  const stopLive = startLive(server);
  return () => stopLive();
}
