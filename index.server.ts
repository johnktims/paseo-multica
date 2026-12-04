import type { PluginServerContext } from "@getpaseo/plugin/server";
import { addComment, assignIssue, getAgents, getComments, getIssue, getIssues, getPins, getTree, setPin } from "./server/handlers";
import { addCommentRpc, agentsRpc, assignRpc, commentsRpc, issueRpc, issuesRpc, pinsRpc, setPinRpc, treeRpc } from "./shared/contracts";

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
  return () => {};
}
